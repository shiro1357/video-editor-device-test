// 縦書きの字の置き方の決まり。純粋な関数。全角の字は立てて 1 字ぶん（1em）。半角の英数字と、横に伸びる記号・かっこは、右へ 90 度寝かせる。
// 句読点は右上へ、小さい仮名は少し右上へ寄せる。どれも「実験的な初期値」。
const TURNED = new Set('ー〜～（）「」『』【】〔〕［］｛｝〈〉《》…‥—―－＝：；｜');
const CORNER = new Set('、。，．');
const SMALL = new Set('ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮヵヶ');

/** 右へ寝かせる字か。 @param {string} ch */
export const isTurned = ch => TURNED.has(ch) || /^[\x20-\x7e\u00a0-\u024f]/.test(ch);
/** 立てた字のずらし（字の大きさに対する割合。右・下が正）。 @param {string} ch */
export const uprightShift = ch => (CORNER.has(ch) ? { x: 0.6, y: -0.6 } : SMALL.has(ch) ? { x: 0.1, y: -0.1 } : { x: 0, y: 0 });
