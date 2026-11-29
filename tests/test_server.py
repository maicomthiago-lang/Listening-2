import io
import os
import sys
import tempfile
import types
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

import requests

import server


class ServerTestCase(unittest.TestCase):
    def setUp(self):
        self.client = server.app.test_client()
        self._orig_token = os.environ.get("AUDD_API_TOKEN")

    def tearDown(self):
        if self._orig_token is None:
            os.environ.pop("AUDD_API_TOKEN", None)
        else:
            os.environ["AUDD_API_TOKEN"] = self._orig_token

    def _fake_yt_dlp(self, extension="mp3", size=32):
        class FakeYoutubeDL:
            def __init__(self, options):
                self.options = options

            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

            def extract_info(self, _url, download=False):
                self.assert_download = download
                target = Path(self.options["outtmpl"]).parent / f"sample.{extension}"
                target.write_bytes((b"ID3" if extension == "mp3" else b"video") + b"x" * max(0, size - 3))
                return {"id": "sample", "title": "sample"}

        return types.SimpleNamespace(YoutubeDL=FakeYoutubeDL)

    def test_video_download_caps_at_4k_and_prefers_best_available_resolution(self):
        fake_ffmpeg = types.SimpleNamespace(get_ffmpeg_exe=lambda: "ffmpeg")
        with tempfile.TemporaryDirectory() as directory, patch.dict(
            sys.modules, {"imageio_ffmpeg": fake_ffmpeg}
        ):
            options = server._download_options("video", 2160, Path(directory))

        self.assertIn("[height<=2160][ext=mp4]", options["format"])
        self.assertEqual(options["format_sort"], ["res", "vcodec:avc", "acodec:m4a"])

    def test_video_download_defaults_to_4k_quality_cap(self):
        fake_module = self._fake_yt_dlp("mp4", 32)
        selected_qualities = []

        def fake_options(_kind, quality, directory):
            selected_qualities.append(quality)
            return {"outtmpl": str(directory / "%(title)s.%(ext)s")}

        with patch.dict(sys.modules, {"yt_dlp": fake_module}), patch(
            "server._download_options", side_effect=fake_options
        ):
            response = self.client.get(
                "/api/download",
                query_string={"url": "https://www.youtube.com/watch?v=example", "kind": "video"},
                buffered=True,
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(selected_qualities, [2160])
        response.close()

    def test_download_rejects_non_youtube_url(self):
        response = self.client.get("/api/download", query_string={"url": "https://example.com/video"})
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.get_json()["code"], "invalid_source")
        response.close()

    def test_download_returns_mp3_attachment(self):
        fake_module = self._fake_yt_dlp("mp3", 32)
        with patch.dict(sys.modules, {"yt_dlp": fake_module}), patch(
            "server._download_options", side_effect=lambda _kind, _quality, directory: {
                "outtmpl": str(directory / "%(title)s.%(ext)s")
            }
        ):
            response = self.client.get(
                "/api/download",
                query_string={"url": "https://www.youtube.com/watch?v=example", "kind": "audio"},
                buffered=True,
            )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.mimetype, "audio/mpeg")
        self.assertIn("attachment", response.headers["Content-Disposition"])
        self.assertTrue(response.data.startswith(b"ID3"))
        response.close()

    def test_download_rejects_large_serverless_file(self):
        fake_module = self._fake_yt_dlp("mp4", server.SERVERLESS_DOWNLOAD_LIMIT + 1)
        with patch.dict(os.environ, {"VERCEL": "1"}), patch.dict(sys.modules, {"yt_dlp": fake_module}), patch(
            "server._download_options", side_effect=lambda _kind, _quality, directory: {
                "outtmpl": str(directory / "%(title)s.%(ext)s")
            }
        ):
            response = self.client.get(
                "/api/download",
                query_string={"url": "https://youtu.be/example", "kind": "video"},
            )
        self.assertEqual(response.status_code, 413)
        self.assertEqual(response.get_json()["code"], "serverless_size_limit")
        response.close()

    def test_home_serves_html_and_security_headers(self):
        response = self.client.get("/")
        self.assertEqual(response.status_code, 200)
        self.assertIn("text/html", response.content_type)
        self.assertIn(b"/static/app.js", response.data)
        self.assertEqual(response.headers.get("X-Content-Type-Options"), "nosniff")
        self.assertEqual(response.headers.get("Referrer-Policy"), "no-referrer")
        response.close()

    def test_static_assets_are_served(self):
        css_resp = self.client.get("/static/styles.css")
        js_resp = self.client.get("/static/app.js")
        self.assertEqual(css_resp.status_code, 200)
        self.assertEqual(js_resp.status_code, 200)
        css_resp.close()
        js_resp.close()

    def test_pwa_assets_and_capacitor_preflight(self):
        manifest = self.client.get("/manifest.webmanifest")
        worker = self.client.get("/sw.js")
        self.assertEqual(manifest.status_code, 200)
        self.assertIn("manifest+json", manifest.content_type)
        self.assertEqual(worker.status_code, 200)
        self.assertEqual(worker.headers.get("Service-Worker-Allowed"), "/")
        manifest.close()
        worker.close()

        preflight = self.client.options(
            "/api/recognize",
            headers={
                "Origin": "https://localhost",
                "Access-Control-Request-Method": "POST",
                "Access-Control-Request-Headers": "content-type,x-audd-token",
            },
        )
        self.assertEqual(preflight.status_code, 200)
        self.assertEqual(preflight.headers.get("Access-Control-Allow-Origin"), "https://localhost")
        self.assertIn("X-AudD-Token", preflight.headers.get("Access-Control-Allow-Headers", ""))
        preflight.close()

    def test_status_without_token(self):
        os.environ.pop("AUDD_API_TOKEN", None)
        response = self.client.get("/api/status")
        self.assertEqual(response.status_code, 200)
        data = response.get_json()
        self.assertTrue(data["ok"])
        self.assertFalse(data["configured"])
        self.assertFalse(data["demo_mode"])

    def test_status_with_demo_token(self):
        os.environ["AUDD_API_TOKEN"] = "test"
        response = self.client.get("/api/status")
        data = response.get_json()
        self.assertTrue(data["configured"])
        self.assertTrue(data["demo_mode"])

    def test_recognize_returns_503_when_token_missing(self):
        os.environ.pop("AUDD_API_TOKEN", None)
        response = self.client.post("/api/recognize")
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.get_json()["code"], "missing_token")

    @patch("server.requests.post")
    def test_recognize_accepts_session_header_token_when_env_missing(self, mock_post):
        os.environ.pop("AUDD_API_TOKEN", None)
        fake_response = MagicMock()
        fake_response.raise_for_status.return_value = None
        fake_response.json.return_value = {"status": "success", "result": None}
        mock_post.return_value = fake_response

        response = self.client.post(
            "/api/recognize",
            headers={"X-AudD-Token": "test"},
            data={"audio": (io.BytesIO(b"RIFF....WAVE"), "sample.wav")},
            content_type="multipart/form-data",
        )
        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.get_json()["found"])

    def test_recognize_returns_400_when_audio_missing(self):
        os.environ["AUDD_API_TOKEN"] = "test"
        response = self.client.post("/api/recognize")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.get_json()["code"], "missing_audio")

    def test_recognize_returns_400_when_audio_empty(self):
        os.environ["AUDD_API_TOKEN"] = "test"
        response = self.client.post(
            "/api/recognize",
            data={"audio": (io.BytesIO(b""), "empty.wav")},
            content_type="multipart/form-data",
        )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.get_json()["code"], "empty_audio")

    @patch("server._resolve_youtube_video_url", return_value="https://www.youtube.com/watch?v=fJ9rUzIMcZQ")
    @patch("server.requests.post")
    def test_recognize_success_extracts_full_metadata(self, mock_post, mock_resolve_yt):
        os.environ["AUDD_API_TOKEN"] = "secret-token"
        fake_response = MagicMock()
        fake_response.raise_for_status.return_value = None
        fake_response.json.return_value = {
            "status": "success",
            "result": {
                "title": "Bohemian Rhapsody",
                "artist": "Queen",
                "album": "A Night at the Opera",
                "release_date": "1975-10-31",
                "label": "EMI",
                "timecode": "01:12",
                "song_link": "https://lis.tn/example",
                "spotify": {
                    "preview_url": "https://p.scdn.co/mp3-preview/example",
                    "duration_ms": 354320,
                    "external_urls": {"spotify": "https://open.spotify.com/track/123"},
                    "album": {
                        "name": "A Night at the Opera",
                        "images": [{"url": "https://i.scdn.co/image/cover.jpg"}],
                    },
                },
                "apple_music": {
                    "url": "https://music.apple.com/track/123",
                    "artwork": {"url": "https://is1-ssl.mzstatic.com/image/{w}x{h}bb.jpg"},
                },
            },
        }
        mock_post.return_value = fake_response

        response = self.client.post(
            "/api/recognize",
            data={"audio": (io.BytesIO(b"RIFF....WAVE"), "sample.wav")},
            content_type="multipart/form-data",
        )
        self.assertEqual(response.status_code, 200)
        data = response.get_json()
        self.assertTrue(data["found"])
        self.assertEqual(data["title"], "Bohemian Rhapsody")
        self.assertEqual(data["artist"], "Queen")
        self.assertEqual(data["cover_url"], "https://i.scdn.co/image/cover.jpg")
        self.assertEqual(data["spotify_url"], "https://open.spotify.com/track/123")
        self.assertEqual(data["apple_music_url"], "https://music.apple.com/track/123")
        self.assertEqual(data["preview_url"], "https://p.scdn.co/mp3-preview/example")
        self.assertEqual(data["links"], "https://lis.tn/example")
        self.assertEqual(data["youtube_url"], "https://www.youtube.com/watch?v=fJ9rUzIMcZQ")
        mock_resolve_yt.assert_called_once_with("Bohemian Rhapsody", "Queen")

    @patch("server.requests.post")
    def test_recognize_no_match(self, mock_post):
        os.environ["AUDD_API_TOKEN"] = "test"
        fake_response = MagicMock()
        fake_response.raise_for_status.return_value = None
        fake_response.json.return_value = {"status": "success", "result": None}
        mock_post.return_value = fake_response

        response = self.client.post(
            "/api/recognize",
            data={"audio": (io.BytesIO(b"RIFF....WAVE"), "sample.wav")},
            content_type="multipart/form-data",
        )
        self.assertEqual(response.status_code, 200)
        data = response.get_json()
        self.assertFalse(data["found"])
        self.assertIsNone(data["title"])

    @patch("server.requests.post")
    def test_recognize_provider_error(self, mock_post):
        os.environ["AUDD_API_TOKEN"] = "test"
        fake_response = MagicMock()
        fake_response.raise_for_status.return_value = None
        fake_response.json.return_value = {
            "status": "error",
            "error": {"error_message": "API limit exceeded"},
        }
        mock_post.return_value = fake_response

        response = self.client.post(
            "/api/recognize",
            data={"audio": (io.BytesIO(b"RIFF....WAVE"), "sample.wav")},
            content_type="multipart/form-data",
        )
        self.assertEqual(response.status_code, 502)
        self.assertEqual(response.get_json()["error"], "API limit exceeded")

    @patch("server.requests.post", side_effect=requests.Timeout)
    def test_recognize_timeout_returns_504(self, _mock_post):
        os.environ["AUDD_API_TOKEN"] = "test"
        response = self.client.post(
            "/api/recognize",
            data={"audio": (io.BytesIO(b"RIFF....WAVE"), "sample.wav")},
            content_type="multipart/form-data",
        )
        self.assertEqual(response.status_code, 504)
        self.assertEqual(response.get_json()["code"], "provider_timeout")

    def test_load_dotenv_does_not_override_existing_vars(self):
        with tempfile.TemporaryDirectory() as tmpdir:
            env_file = Path(tmpdir) / ".env"
            env_file.write_text(
                '# comment\nLISTEN_TEST_A="from_file"\nLISTEN_TEST_B=from_file\n',
                encoding="utf-8",
            )
            os.environ["LISTEN_TEST_B"] = "already_set"
            try:
                server.load_dotenv(env_file)
                self.assertEqual(os.environ.get("LISTEN_TEST_A"), "from_file")
                self.assertEqual(os.environ.get("LISTEN_TEST_B"), "already_set")
            finally:
                os.environ.pop("LISTEN_TEST_A", None)
                os.environ.pop("LISTEN_TEST_B", None)

    def test_youtube_auth_returns_503_when_not_configured(self):
        orig_id = os.environ.pop("GOOGLE_CLIENT_ID", None)
        orig_secret = os.environ.pop("GOOGLE_CLIENT_SECRET", None)
        try:
            response = self.client.get("/api/youtube/auth")
            self.assertEqual(response.status_code, 503)
            self.assertEqual(response.get_json()["code"], "youtube_not_configured")
        finally:
            if orig_id is not None:
                os.environ["GOOGLE_CLIENT_ID"] = orig_id
            if orig_secret is not None:
                os.environ["GOOGLE_CLIENT_SECRET"] = orig_secret

    def test_root_handles_youtube_oauth_denied_callback(self):
        with self.client.session_transaction() as sess:
            sess["yt_oauth_state"] = "state123"
        response = self.client.get("/?error=access_denied")
        self.assertEqual(response.status_code, 302)
        self.assertTrue(response.headers["Location"].endswith("/?youtube=denied"))

    def test_youtube_auth_respects_https_proxy_headers(self):
        orig_id = os.environ.get("GOOGLE_CLIENT_ID")
        orig_secret = os.environ.get("GOOGLE_CLIENT_SECRET")
        orig_redir = os.environ.pop("GOOGLE_REDIRECT_URI", None)
        os.environ["GOOGLE_CLIENT_ID"] = "client-id"
        os.environ["GOOGLE_CLIENT_SECRET"] = "client-secret"
        try:
            response = self.client.get(
                "/api/youtube/auth",
                headers={"X-Forwarded-Proto": "https", "X-Forwarded-Host": "listen.vercel.app"},
            )
            self.assertEqual(response.status_code, 302)
            self.assertIn("https%3A%2F%2Flisten.vercel.app%2Fapi%2Fyoutube%2Fcallback", response.headers["Location"])
        finally:
            if orig_id is None:
                os.environ.pop("GOOGLE_CLIENT_ID", None)
            else:
                os.environ["GOOGLE_CLIENT_ID"] = orig_id
            if orig_secret is None:
                os.environ.pop("GOOGLE_CLIENT_SECRET", None)
            else:
                os.environ["GOOGLE_CLIENT_SECRET"] = orig_secret
            if orig_redir is not None:
                os.environ["GOOGLE_REDIRECT_URI"] = orig_redir

    def test_youtube_add_requires_connected_account(self):
        response = self.client.post(
            "/api/youtube/add",
            json={"title": "Bohemian Rhapsody", "artist": "Queen", "kind": "both"},
        )
        self.assertEqual(response.status_code, 401)
        self.assertEqual(response.get_json()["code"], "youtube_not_connected")

    @patch("server._add_video_to_playlist")
    @patch("server._search_youtube_video")
    @patch("server._find_or_create_playlist")
    def test_youtube_add_both_adds_audio_and_video(self, mock_playlist, mock_search, mock_add):
        mock_playlist.return_value = {"id": "PL123", "title": "Listen — Offline"}
        mock_search.side_effect = [
            {"video_id": "vid_audio", "title": "Song (Official Audio)", "url": "https://www.youtube.com/watch?v=vid_audio"},
            {"video_id": "vid_video", "title": "Song (Official Video)", "url": "https://www.youtube.com/watch?v=vid_video"},
        ]

        with self.client.session_transaction() as sess:
            sess["yt_access_token"] = "fake-token"
            sess["yt_expires_at"] = 9999999999

        response = self.client.post(
            "/api/youtube/add",
            json={
                "title": "Bohemian Rhapsody",
                "artist": "Queen",
                "playlist_name": "Listen — Offline",
                "kind": "both",
            },
        )
        self.assertEqual(response.status_code, 200)
        data = response.get_json()
        self.assertTrue(data["ok"])
        self.assertEqual(data["playlist_id"], "PL123")
        self.assertEqual(len(data["added"]), 2)
        self.assertEqual(data["added"][0]["kind"], "audio")
        self.assertEqual(data["added"][1]["kind"], "video")
        self.assertEqual(mock_add.call_count, 2)

    @patch("server._add_video_to_playlist")
    @patch("server._search_youtube_video")
    @patch("server._find_or_create_playlist")
    def test_youtube_add_both_deduplicates_same_video_id(self, mock_playlist, mock_search, mock_add):
        mock_playlist.return_value = {"id": "PL123", "title": "Listen — Offline"}
        same = {"video_id": "same_id", "title": "Song", "url": "https://www.youtube.com/watch?v=same_id"}
        mock_search.side_effect = [same, same]

        with self.client.session_transaction() as sess:
            sess["yt_access_token"] = "fake-token"
            sess["yt_expires_at"] = 9999999999

        response = self.client.post(
            "/api/youtube/add",
            json={"title": "Song", "artist": "Artist", "kind": "both"},
        )
        self.assertEqual(response.status_code, 200)
        data = response.get_json()
        self.assertEqual(len(data["added"]), 1)
        self.assertEqual(mock_add.call_count, 1)

    @patch("server.requests.post")
    def test_recognize_session_header_overrides_demo_token(self, mock_post):
        os.environ["AUDD_API_TOKEN"] = "test"
        fake_response = MagicMock()
        fake_response.raise_for_status.return_value = None
        fake_response.json.return_value = {"status": "success", "result": None}
        mock_post.return_value = fake_response

        response = self.client.post(
            "/api/recognize",
            headers={"X-AudD-Token": "custom-real-token"},
            data={"audio": (io.BytesIO(b"RIFF....WAVE"), "sample.wav")},
            content_type="multipart/form-data",
        )
        self.assertEqual(response.status_code, 200)
        sent_data = mock_post.call_args.kwargs["data"]
        self.assertEqual(sent_data["api_token"], "custom-real-token")

    def test_download_by_title_and_artist_uses_ytsearch(self):
        captured_urls = []

        class SearchFakeYoutubeDL:
            def __init__(self, options):
                self.options = options

            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

            def extract_info(self, url, download=False):
                captured_urls.append(url)
                target = Path(self.options["outtmpl"]).parent / "found_video.mp4"
                target.write_bytes(b"video" + b"x" * 64)
                return {"entries": [{"id": "abc123", "title": "Found Video"}]}

        fake_module = types.SimpleNamespace(YoutubeDL=SearchFakeYoutubeDL)
        with patch.dict(sys.modules, {"yt_dlp": fake_module}), patch(
            "server._download_options",
            side_effect=lambda _kind, _quality, directory: {"outtmpl": str(directory / "%(title)s.%(ext)s")},
        ):
            response = self.client.get(
                "/api/download",
                query_string={"title": "Bohemian Rhapsody", "artist": "Queen", "kind": "video", "quality": "2160"},
                buffered=True,
            )

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.mimetype, "video/mp4")
        self.assertEqual(captured_urls, ["ytsearch1:Queen Bohemian Rhapsody"])
        response.close()

    def test_download_requires_url_or_search_query(self):
        response = self.client.get("/api/download", query_string={"kind": "video"})
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.get_json()["code"], "missing_source")
        response.close()

    def test_resolve_youtube_video_url_builds_watch_url(self):
        class FlatSearchFakeYoutubeDL:
            def __init__(self, options):
                self.options = options

            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

            def extract_info(self, url, download=False):
                assert url == "ytsearch1:Queen Bohemian Rhapsody"
                assert download is False
                return {"entries": [{"id": "fJ9rUzIMcZQ", "title": "Queen - Bohemian Rhapsody"}]}

        fake_module = types.SimpleNamespace(YoutubeDL=FlatSearchFakeYoutubeDL)
        with patch.dict(sys.modules, {"yt_dlp": fake_module}):
            url = server._resolve_youtube_video_url("Bohemian Rhapsody", "Queen")
        self.assertEqual(url, "https://www.youtube.com/watch?v=fJ9rUzIMcZQ")

    def test_vercel_api_entrypoint_exposes_flask_app(self):
        import importlib
        api_index = importlib.import_module("api.index")
        self.assertIs(api_index.app, server.app)
        response = api_index.app.test_client().get("/api/status")
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.get_json()["ok"])

    def test_download_audio_without_ffmpeg_returns_m4a(self):
        fake_module = self._fake_yt_dlp("m4a", 64)
        with patch.dict(os.environ, {"VERCEL": "1"}), patch.dict(
            sys.modules, {"yt_dlp": fake_module, "imageio_ffmpeg": None}
        ), patch("server.shutil.which", return_value=None):
            options = server._download_options("audio", 2160, Path(tempfile.gettempdir()))
            self.assertNotIn("postprocessors", options)
            response = self.client.get(
                "/api/download",
                query_string={"url": "https://youtu.be/example", "kind": "audio"},
                buffered=True,
            )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.mimetype, "audio/mp4")
        response.close()


if __name__ == "__main__":
    unittest.main()
