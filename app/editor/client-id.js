// サイトに組み込む Google のクライアント ID（ウェブ アプリケーション）。秘密の値ではない（ログインのときにブラウザーから見える）。
// 使えるサイトは、Google 側の「承認済みの JavaScript 生成元」で絞る。クライアントシークレット（GOCSPX-）は、ここにも他のどこにも書かない。
// 組み込んであるので、画面で貼る必要はない。端末で貼った値があれば、そちらを使う。
export const BUILT_IN_CLIENT_ID = '855842444107-1vbrifggj81vept5qjikn7en4lg0vbnu.apps.googleusercontent.com';
// 使わなくなった ID。端末に貼って残っていても、組み込みの方を使う。
export const RETIRED_CLIENT_IDS = Object.freeze(['103197296599-5lete63k6b5ed9fhm1sj1hk8urautoui.apps.googleusercontent.com']);
