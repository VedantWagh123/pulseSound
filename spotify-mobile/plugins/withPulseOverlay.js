const {
  withAndroidManifest,
  withDangerousMod,
  withGradleProperties,
  withMainApplication,
  createRunOncePlugin,
} = require('@expo/config-plugins');
const fs = require('fs');
const path = require('path');

const withPulseOverlayManifest = (config) => {
  return withAndroidManifest(config, async (config) => {
    const androidManifest = config.modResults;
    const { manifest } = androidManifest;

    if (!manifest['uses-permission']) {
      manifest['uses-permission'] = [];
    }

    // 1. Remove dangerous permissions that trigger Google Play Protect "Harmful App / Audio Spyware" warnings
    manifest['uses-permission'] = manifest['uses-permission'].filter((p) => {
      const name = p.$['android:name'] || '';
      return (
        !name.includes('RECORD_AUDIO') &&
        !name.includes('MICROPHONE') &&
        !name.includes('MODIFY_AUDIO_SETTINGS')
      );
    });

    // 2. Ensure only legitimate music streaming & overlay permissions are declared
    const safePermissions = [
      'android.permission.INTERNET',
      'android.permission.ACCESS_NETWORK_STATE',
      'android.permission.SYSTEM_ALERT_WINDOW',
      'android.permission.FOREGROUND_SERVICE',
      'android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK',
      'android.permission.POST_NOTIFICATIONS',
      'android.permission.WAKE_LOCK',
    ];

    safePermissions.forEach((perm) => {
      const exists = manifest['uses-permission'].some(
        (p) => p.$['android:name'] === perm
      );
      if (!exists) {
        manifest['uses-permission'].push({
          $: { 'android:name': perm },
        });
      }
    });

    const application = manifest.application?.[0];
    if (application) {
      if (!application.$) {
        application.$ = {};
      }

      // Explicitly allow cleartext HTTP communication for local streaming & APIs (fixes java.net.UnknownServiceException)
      application.$['android:usesCleartextTraffic'] = 'true';
      application.$['android:networkSecurityConfig'] = '@xml/network_security_config';

      if (!application.service) {
        application.service = [];
      }

      const serviceName = 'com.spotify.mobileapp.PulseFloatingOverlayService';
      const serviceExists = application.service.some(
        (s) => s.$['android:name'] === serviceName || s.$['android:name'] === '.PulseFloatingOverlayService'
      );

      if (!serviceExists) {
        application.service.push({
          $: {
            'android:name': '.PulseFloatingOverlayService',
            'android:enabled': 'true',
            'android:exported': 'false',
            'android:foregroundServiceType': 'mediaPlayback',
          },
        });
      } else {
        const existing = application.service.find(
          (s) => s.$['android:name'] === serviceName || s.$['android:name'] === '.PulseFloatingOverlayService'
        );
        if (existing && existing.$) {
          existing.$['android:foregroundServiceType'] = 'mediaPlayback';
        }
      }
    }

    return config;
  });
};

const withPulseOverlayNativeFiles = (config) => {
  return withDangerousMod(config, [
    'android',
    async (config) => {
      const projectRoot = config.modRequest.projectRoot;
      const androidSrcDir = path.join(
        projectRoot,
        'android',
        'app',
        'src',
        'main',
        'java',
        'com',
        'spotify',
        'mobileapp'
      );

      const templatesDir = path.join(projectRoot, 'plugins', 'native-android');

      if (fs.existsSync(templatesDir)) {
        if (!fs.existsSync(androidSrcDir)) {
          fs.mkdirSync(androidSrcDir, { recursive: true });
        }

        const files = [
          'PulseFloatingOverlayService.kt',
          'PulseOverlayModule.kt',
          'PulseOverlayPackage.kt',
        ];

        files.forEach((file) => {
          const src = path.join(templatesDir, file);
          const dest = path.join(androidSrcDir, file);
          if (fs.existsSync(src)) {
            fs.copyFileSync(src, dest);
            console.log(`[withPulseOverlay] Copied ${file} to Android project`);
          }
        });

        // Copy high-aesthetic anime character bubble icon to Android res/drawable
        const resDrawableDir = path.join(projectRoot, 'android', 'app', 'src', 'main', 'res', 'drawable');
        if (!fs.existsSync(resDrawableDir)) {
          fs.mkdirSync(resDrawableDir, { recursive: true });
        }
        const bubbleIconSrc = path.join(templatesDir, 'pulse_bubble_icon.png');
        const bubbleIconDest = path.join(resDrawableDir, 'pulse_bubble_icon.png');
        if (fs.existsSync(bubbleIconSrc)) {
          fs.copyFileSync(bubbleIconSrc, bubbleIconDest);
          console.log('[withPulseOverlay] Copied pulse_bubble_icon.png to Android res/drawable');
        }
      }

      // Generate network_security_config.xml to permanently allow cleartext HTTP communication on all devices
      const resXmlDir = path.join(projectRoot, 'android', 'app', 'src', 'main', 'res', 'xml');
      if (!fs.existsSync(resXmlDir)) {
        fs.mkdirSync(resXmlDir, { recursive: true });
      }

      const networkConfigContent = `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="true">
        <trust-anchors>
            <certificates src="system" />
            <certificates src="user" />
        </trust-anchors>
    </base-config>
    <domain-config cleartextTrafficPermitted="true">
        <domain includeSubdomains="true">10.13.120.4</domain>
        <domain includeSubdomains="true">10.63.239.4</domain>
        <domain includeSubdomains="true">10.92.55.4</domain>
        <domain includeSubdomains="true">192.168.1.4</domain>
        <domain includeSubdomains="true">192.168.0.4</domain>
        <domain includeSubdomains="true">10.0.2.2</domain>
        <domain includeSubdomains="true">localhost</domain>
        <domain includeSubdomains="true">127.0.0.1</domain>
    </domain-config>
</network-security-config>
`;
      fs.writeFileSync(path.join(resXmlDir, 'network_security_config.xml'), networkConfigContent, 'utf8');
      console.log('[withPulseOverlay] Generated network_security_config.xml with cleartextTrafficPermitted=true');

      return config;
    },
  ]);
};

const withPulseOverlayMainApplication = (config) => {
  return withMainApplication(config, (config) => {
    let contents = config.modResults.contents;
    if (contents && !contents.includes('PulseOverlayPackage')) {
      if (contents.includes('PackageList(this).packages.apply {')) {
        contents = contents.replace(
          'PackageList(this).packages.apply {',
          'PackageList(this).packages.apply {\n              add(PulseOverlayPackage())'
        );
      } else if (contents.includes('PackageList(this).packages')) {
        contents = contents.replace(
          'PackageList(this).packages',
          'PackageList(this).packages.toMutableList().apply { add(PulseOverlayPackage()) }'
        );
      }
      config.modResults.contents = contents;
      console.log('[withPulseOverlay] Registered PulseOverlayPackage in MainApplication');
    }
    return config;
  });
};

// Optimize APK File Size by targeting modern physical phone CPUs (arm64-v8a)
const withPulseOptimizedGradle = (config) => {
  return withGradleProperties(config, (config) => {
    const propertiesToAdd = [
      { type: 'property', key: 'reactNativeArchitectures', value: 'arm64-v8a' },
    ];
    propertiesToAdd.forEach((prop) => {
      const idx = config.modResults.findIndex((item) => item.key === prop.key);
      if (idx >= 0) {
        config.modResults[idx] = prop;
      } else {
        config.modResults.push(prop);
      }
    });
    return config;
  });
};

const withPulseOverlay = (config) => {
  config = withPulseOverlayManifest(config);
  config = withPulseOverlayNativeFiles(config);
  config = withPulseOverlayMainApplication(config);
  config = withPulseOptimizedGradle(config);
  return config;
};

module.exports = createRunOncePlugin(withPulseOverlay, 'withPulseOverlay', '1.0.0');
