export const environment = {
  production: true,
  apiBaseUrl: 'https://mainapi.odivon.com/api/v1',
  useEmulators: false,
  firebase: {
    apiKey: 'AIzaSyAu1u-wKeR9RQBhp6lqUvo64ZbQ5fNDIGg',
    authDomain: 'odivon-main-api-a2095.firebaseapp.com',
    projectId: 'odivon-main-api-a2095',
    storageBucket: 'odivon-main-api-a2095.firebasestorage.app',
    messagingSenderId: '845036233177',
    appId: '1:845036233177:web:ba0cbe0dcdb48e197bf9c8',
  },
  trialDurationDays: 14,
  // Google Analytics 4. Ölçüm kimliği GA4 > Yönetici > Veri akışları > Web akışında
  // "G-XXXXXXXXXX" biçiminde yazar. Boş ya da geçersizse GA hiç yüklenmez.
  // Yükleme her zaman kullanıcının çerez onayına (Analitik) bağlıdır.
  analytics: {
    enabled: true,
    measurementId: 'G-V9R095FYHS',
  },
};
