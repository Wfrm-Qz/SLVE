# ブランチ保護と公開の手順

変更ごとに Issue を作成し、最新の `develop` から `issue/番号-概要` を作る。通常の PR は `develop` 宛て、公開用の PR はこのリポジトリの `develop` から `main` 宛てに作る。公開用のマージには履歴がつながるマージコミットを使う。

## GitHub 側の初回設定

ルールの定義は [protect-main.json](../.github/rulesets/protect-main.json) と [protect-develop.json](../.github/rulesets/protect-develop.json) にある。ファイルをコミットしただけでは GitHub 上の保護は有効にならない。

1. 両ブランチが存在することを確認する。初回は導入用 PR で `CI` の各ジョブが成功してから、設定内容を確認した作業ブランチで次のコマンドを実行する。Node.js 24 と、このリポジトリの管理者として認証した GitHub CLI が必要。npm 依存のインストールは不要。
2. [Settings → Rules → Rulesets](https://github.com/Wfrm-Qz/SLVE/settings/rules) で両方が Active であることを確認する。初回の Ruleset Drift が未設定のため失敗していれば、設定後に再実行する。
3. 導入用 PR を `develop` へマージし、続いて `develop → main` の PR を作る。CI 成功と保護の有効化を確認したうえで公開用 PR をマージする。

```powershell
gh auth status
node tools/rulesets.mjs --apply
node tools/rulesets.mjs --check
```

適用先は `Wfrm-Qz/SLVE` に固定している。`--apply` は不足しているルールセットだけを作成する。既存設定が異なるときは上書きせず停止する。途中で中断しても再実行できる。管理者の認証情報は GitHub Actions に登録しない。

## マージ条件

- 両ブランチで直接更新、削除、強制プッシュを禁止する。原則としてコードオーナーを含む承認 1 件、直近の更新に対する別の人の承認、コメントの解決が必要。新しいコミットにより古い承認を取り消す。
- 更新を制限しているため、マージできるのは管理者。管理者も PR が必要で、PR 経由に限り例外を使用できる。単独開発で自己承認できない場合も、差分と各チェックの結果を確認してから判断する。
- 共通の必須チェックは `public-ready`、`lint`、`test`、`build`、`e2e`。`main` には `main-source` とベースブランチの最新化も必要。
- `e2e` は Chrome で配布版を開き、Wasm、マニュアル全 7 章、30〜59 番のフレームの切り出しと圧縮データの一致を検査する。編集機能の変更時は [README](../README.md) の `npm run test:e2e` も Windows で実行する。
- Ruleset Drift は関連ファイルの変更時、週次、手動で設定を比較する。読み取り専用の CI で例外設定が非表示の場合は警告が出る。管理者の端末で `npm run rulesets:check` を実行すると例外も含めて検証できる。

## ローカルでの誤操作を防ぐ

`npm ci` 後に `npm run public:check` で公開対象、静的検査、テスト、ビルドをまとめて確認できる。ブラウザ検査には Chrome、Python 3、FFmpeg と ffprobe を用意し、`npm run test:ci-browser` を使う。

各クローンで `git config --local core.hooksPath .githooks` を設定すると、push 時に保護対象への直接変更を拒否し、それ以外では `npm run public:check` を実行する。既存の hooksPath がある場合は内容を確認してから設定する。
