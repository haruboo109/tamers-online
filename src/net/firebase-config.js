// Firebase の設定を貼る場所（作業フォルダの docs/firebase-setup.md の手順5・6。公開用フォルダには入れていない）。
// はじめは enabled: false。このときは、ひとり用の LocalNet（AIの魔獣使い・タブどうしの通信）で動き、ログインの画面も出ません。
// Firebase のサイトで「ウェブアプリを追加」すると表示される firebaseConfig の中身を、下の config にそのまま貼り、enabled を true にします。
// true にすると、タイトルに「ログイン」「新しく登録」（プレイヤー名＋パスワード）が出て、セーブがクラウドに保存されます。
export const FIREBASE = {
  enabled: false,
  config: {
    apiKey: '',
    authDomain: '',
    databaseURL: '',
    projectId: '',
    storageBucket: '',
    messagingSenderId: '',
    appId: '',
  },
  // ずる対策（なくても動く）：App Check の reCAPTCHA v3 の「サイトキー」を貼る（作業フォルダの docs/firebase-setup.md の手順9）
  appCheckSiteKey: '',
  // Firebase の公式モジュールは版を固定して読み込む（gstatic）
  sdkVersion: '11.0.2',
};
