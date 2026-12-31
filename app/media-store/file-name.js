// 取り込んだ素材の、元のファイル名（どの動画かを見分けるため。保存庫の印と編集データに書く）。DOM に触らない。
// 記録・例外には入れない。

/** 名前の上限（文字数）。 */
export const FILE_NAME_MAX = 100;
/** このアプリが作ったファイルの名前は、手がかりにならないので、残さない。 */
const MADE_HERE = /^(shape-1_.*|voicevox-\d+\.wav|recording\.wav|freeze\.png|media\.(png|mp4)|media(-cutout)?\.(png|mp4))$/i;

/** 残してよい形の名前。残さないときは ''。 @param {unknown} name */
export function cleanFileName(name) {
  if (typeof name !== 'string') return '';
  const s = Array.from(name.replace(/[\u0000-\u001f\u007f\\/]/g, ' ').trim()).slice(0, FILE_NAME_MAX).join('').trim();
  return MADE_HERE.test(s) ? '' : s;
}
/** 番号で付けた名前（「動画 1」など）でなければ、その名前。そうなら ''。 @param {unknown} name */
export const realName = name => (typeof name === 'string' && !/^(動画|音|画像) \d+$/.test(name) && !name.startsWith('図形（') ? name : '');
