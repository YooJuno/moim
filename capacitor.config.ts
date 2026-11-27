import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.yoojunho.moim',
  appName: 'moim',
  webDir: process.env.MOIM_IOS_DEMO === '1' ? 'dist-ios-demo' : 'dist-ios',
  ios: { contentInset: 'never', backgroundColor: '#f7f8fa', preferredContentMode: 'mobile', scheme: 'App' },
  server: { hostname: 'localhost', iosScheme: 'capacitor' },
  plugins: {
    SocialLogin: { providers: { google: true, apple: false, facebook: false, twitter: false, linkedin: false, tiktok: false, telegram: false, oauth2: false }, logLevel: 1 },
    Keyboard: { resize: 'native', resizeOnFullScreen: true },
    StatusBar: { style: 'LIGHT', overlaysWebView: true },
  },
};
export default config;
