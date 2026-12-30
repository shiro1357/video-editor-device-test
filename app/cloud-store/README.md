# クラウド保存の核（`app/cloud-store/`）の説明

開発者向け。画面からは読まない。部品の入口は `index.js`、試験は `tests/step-c/cloud-store/`。

- `google-auth.js`: ログイン（許可は、この中だけ）。
- `drive-storage.js`・`drive-requests.js`: 保存先の窓口（list / load / create / overwrite / trash）。
- `sync.js`: 同期の係。1 つの編集に 1 つ作る。

## つなぐ側が守る 4 つの決まり

守らないと、新しい内容を古い内容で上書きしたり、知らせが消えたりする（点検 中-6）。今は `app/editor/cloud-control.js` と `app/editor/page.js` が守っている。

| 決まり | 守らないと | 今、守っている所 |
|---|---|---|
| クラウドの内容を開いたら、本文と link を 1 回の保存で入れる。分けるなら、**本文が先** | link だけ新しくなった所で閉じると、次に古い本文が、クラウドの新しい内容を黙って上書きする | 本文が枠に入ってから link の控えを書く（`settleFresh`） |
| 編集を開いた直後に、**必ず 1 回 `localSaved` を呼ぶ** | 送っていない編集があっても、「送るものなし」のままになる | 係を作った直後に渡す（`connect` → `hand`） |
| **古い編集**（ファイル・1 つ前の編集）を開いたときは、link を渡さない（`projectId` は変わらない） | 最後に合わせた版を、古い内容で知らせずに上書きする | 控えの `seen`・`ask` で見分け、「ぶつかり」として選んでもらう（`linkFor`） |
| お知らせ（`notice`）は、**画面側でも保存する** | 開き直すと、「残せなかった分がある」という知らせが消える | 「読みました」を押すまで端末に残す（`takeNotice`） |

## 送る前の控え（`sends`・`onSends`）

- 係は、送る**直前**に `onSends` を呼ぶ。渡すのは「どのファイルへ・中身の MD5・土台の版・時刻」だけで、中身は含まない。つなぐ側は**その場で**（待たずに）端末に書く。
- 開き直したら、残っている控えを `sends` で渡す。係はそれで自分の書き込みを見分け、間に入った別の端末の保存を履歴から探して、別のファイルに残し、`notice` で知らせる。
- link とは別に置く。link がまだ無いとき・link を渡せないとき（古い編集を開いた）にも、控えは渡す。
- 結果が分かり、確かめも済み、もう遅れて届くことも無くなったら、係が消すように頼む（`drop`）。
- 遅れて届くかを見直すのは、送ってから 90 秒まで。それより遅く届いたものは、次に送るときに気づく。

## 確かめられないとき

- 履歴を一時的に読めない: `verified: false`。link の `checkFrom` に始まりを残し、次に送るときにまとめて確かめる。
- 土台の版が履歴から消えていた（ドライブは古い版を自動で消す）: もう確かめようがないので、`notice` の `gone` で 1 回だけ知らせ、次からは今の版から確かめる。
- 書いた返事が「ごみ箱の中」だった: 送れたと言わず、「無くなった」（`missing`）として選んでもらう。

## 素材の置き場（VS-28・D-082）: `media-drive.js`・`media-requests.js`

元の動画・BGM・写真と、書き出した動画を、ドライブに置いて取り戻す部品。**画面には、まだつないでいない。** 本物の Google では確かめていない。試験は `tests/step-c/cloud-media/`。

### 使い方（呼び出す順番の例）

```js
const media = createDriveMedia({ fetch: (u, i) => fetch(u, i), auth, now: () => Date.now(), setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: t => clearTimeout(t), createSha256 });
// 利用者が「送る」を押した処理の中で（必要なら、先に auth.login()）
const r = await media.upload({ source: blobSource(file), name: file.name, kind: 'video', mimeType: file.type, sha256: asset.sha256,
  resume: saved, onResume: t => keep(t) /* null なら控えを消す */, onProgress: show, signal: stop.signal });
// r.status: saved / exists / saved-unverified なら終わり。login-required は入り直して、network は戻ってから、同じ呼び出し（resume: saved）。
// space-unknown は、利用者に知らせてから allowUnknownSpace: true で呼び直せる。

const found = await media.find({ sha256: asset.sha256, size: asset.size });   // 別の端末で
if (found.status === 'ok') await media.download({ id: found.entry.id, dest });  // ok のときだけ dest.commit() が呼ばれている
```

- `source` は `{ size, read(start, end) }`。`blobSource(blob)` が作る。`sha256` を渡さないとき（書き出した動画）は、送る前に 1 回読んで作る。
- `dest` は `{ size(), write(bytes), read(start, end), reset(), commit() }`。`write` は後ろに足す。書きかけは `commit` されるまで「完成」にしないこと。`mismatch` のときは `reset` が呼ばれる。
- `kind` は `video` / `bgm` / `photo` / `export`。

### つなぐ側が守ること

- **控え（`resume`）の `url` は、許可と同じ扱い。** 画面・記録・エラーの文に出さない。端末に残すなら、送り終わったら（`onResume(null)`）消す。
- 同じ所で何度も止まるときは、`resume` を渡さずに呼ぶ（最初から送る）。期限切れなどの返事がブラウザーから読めないと、`network` に見えることがあるため。
- 始めるのは、利用者が押したときだけ（モバイル回線で勝手に通信しない）。この部品は、自分からは何も始めない。
- 途中で中止すると、ドライブにファイルはできない（送り終わるまで一覧に出ない）。ただし、**最後の 1 回を送っている間**の中止・通信の切れは、`cancelled`・`network` が返っても、ファイルができていることがある。もう一度 `upload` を呼べば `exists`（または `saved`）になり、2 回は送らない。
- この部品は、ドライブのファイルを消さない・ごみ箱へ入れない・上書きしない。`mismatch` でできてしまったファイルも残る（「ある」とは数えない）。

### 置き方

- フォルダーは編集データと同じ「ブラウザ動画編集」。印は `browserVideoEditor = media`（編集データは `edit`）なので、編集の一覧には混ざらない。ほかに `mediaSha256`（16 進 64 文字）・`mediaSize`・`mediaKind`。
- 「同じ中身がある」は、ごみ箱に無く、印と実際の大きさが同じで、**ドライブが計算した `sha256Checksum` も同じ**ときだけ。指紋が返らないファイルは、もう 1 回送る側に倒す。

### 数値（実験的な初期値。ユーザーの承認済みの値ではない）

1 回に送る量・取り戻す範囲 8 MiB、指紋を作るときに読む量 4 MiB、打ち切り（送る 5 分・受け取りが止まって 60 秒）、やり直し 2・4・8 秒の 3 回、最初からやり直す 2 回、再開用の URL の期限 6.5 日。

### 公式の説明で確かめたこと（2026-12-25）

- [再開できる送り方](https://developers.google.com/workspace/drive/api/guides/manage-uploads): `uploadType=resumable` で始め、返事の `Location` が再開用の URL。最後を除くかたまりは 256 KB の倍数。`Content-Range: bytes */大きさ` で届いた所を聞き、`308` の `Range` を見る（無ければ 1 バイトも届いていない）。再開用の URL は 1 週間で切れる。`5xx` は続きから、ほかの `4xx` は最初から。
- [一部だけの取り戻し](https://developers.google.com/workspace/drive/api/guides/manage-downloads): `alt=media` に `Range`。
- [空き](https://developers.google.com/workspace/drive/api/reference/rest/v3/about): `storageQuota.limit` は、上限が無いときは無い。`about.get` は `drive.file` で呼べる。
- [印](https://developers.google.com/workspace/drive/api/guides/properties): 名前と値で 124 バイトまで。[ファイルの情報](https://developers.google.com/workspace/drive/api/reference/rest/v3/files): `sha256Checksum` は、返せるときに返る。

### 確かめられなかったこと

- ブラウザーから `Location`・`Range` が読めるか（CORS の説明が無い）。`Range` が読めなくても続けられる作りにした。`Location` が読めないと、再開できる送り方は使えない（`no-session-url`）。
- すでに届いた所に重ねて送り直したときの返事、再開用の URL を入り直したあと（新しい許可）で使えるか、同じ URL を別のアカウントで使ったときの返事。
- 取り戻しで `Content-Range` が読めないことは、前の実験で分かっている（D-043）。見ない作りにし、最後に指紋で確かめる。

## NAS（準備中）

プロジェクトごとの保存先は `destinations.js`。NAS は `ready: false` で、選んだプロジェクトはドライブに送らず、端末にだけ保存する。
API が用意できたら:
1. `nas-storage.js` を、`drive-storage.js` と同じ操作と status で書く。
2. NAS のログインの部品を `google-auth.js` と同じ窓口（AuthProvider）で書く。
3. `app/editor/cloud-control.js` で、プロジェクトの保存先に合わせて部品を選ぶ。素材の送受信（`media-drive.js` にあたるもの）も足す。
4. `editor.html`・`editor2.html` の CSP の `connect-src` に接続先を足し、`ready: true` にする。
NAS の名前・URL・ID は、リポジトリに書かない。
