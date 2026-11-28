import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.ouvetag.app",
  appName: "OuveTag",
  webDir: "dist",
  android: {
    allowMixedContent: false,
  },
};

export default config;
