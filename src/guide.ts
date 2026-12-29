import './guide.css'

const pages = [
  {
    id: 'open',
    title: '動画を選ぶ',
    alt: '動画の選択画面。イラストの下に「動画を選ぶ」ボタンがあります。',
    steps: [
      '「動画を選ぶ」を押して、端末内の MP4 または MOV を1本開きます。PC ではファイルを画面にドロップすることもできます。',
      'プレビューで映像の向きを確認します。この例では、6秒の「湖畔.mp4」から3秒間を切り出します。必要な章だけ目次から選んでください。',
    ],
    tip: '映像は H.264 に対応しています。音声は MP4 では AAC-LC または音声なし、MOV では AAC-LC または 16 bit PCM を選んでください。HEVC や HDR の動画は開けません。',
  },
  {
    id: 'range',
    title: '残す範囲を決める',
    alt: '残す範囲の開始は30フレーム・1秒、終了は119フレーム・4秒。合計90フレームです。',
    steps: [
      'スマホでは「範囲」を開きます。時間軸を動かし、再生ボタンの左右で1フレームずつ位置を調整します。',
      '最初に残す場面で「ここを開始に」、最後の場面で「ここを終了に」を押します。フレーム番号や時刻を直接入力することもできます。',
    ],
    tip: '番号は0から始まり、両端を含みます。毎秒30フレームの動画で開始1秒・終了4秒なら、30〜119番の3秒間を残します。',
  },
  {
    id: 'crop',
    title: '画面を切り抜く',
    alt: 'スマホで「切り抜き」を開いた例。映像の四隅に白い取っ手があり、枠の外は暗くなっています。',
    steps: [
      'スマホでは「切り抜き」を開きます。映像上の枠の四隅をドラッグして、残したい部分に合わせます。',
      '枠の内側をドラッグして位置を変えます。「幅」「高さ」「左」「上」にピクセル数を入力しても調整できます。',
    ],
    tip: '同じ枠で動画全体を切り抜きます。幅と高さは偶数に調整されます。「全編集をリセット」を押すと、文字や音量などの設定も元に戻ります。',
  },
  {
    id: 'volume',
    title: '音量を調整する',
    alt: '音量欄に50％を入力し、スライダーが左から4分の1の位置にある例。',
    steps: [
      '「音量」のスライダーを動かすか、％の左にある欄に0〜200の数値を入力します。',
      '元の音量は100％です。0％にすると、書き出す MP4 から音声を取り除きます。',
    ],
    tip: '100％を超える増幅は書き出し時に反映されます。元の動画に音声がない場合は調整できません。',
  },
  {
    id: 'caption',
    title: '文字を入れる',
    alt: '文字入れの設定例。本文は「湖畔の朝」、横50％、縦80％。表示期間は1秒から4秒までです。',
    steps: [
      '「文字入れ」の「本文」に文字を入力し、フォント、サイズ、色を選びます。横と縦の位置は切り抜き後の画面を基準に指定します。',
      '開始・終了を時刻かフレーム番号で指定します。文字が見えないときは、表示期間内の場面に移動してください。',
      '別の文字は「追加」で重ねられます。編集する文字は一覧から選びます。',
    ],
    tip: '端末にないフォントは別の書体で表示されます。書き出す前にプレビューで確認してください。',
  },
  {
    id: 'export',
    title: 'MP4 を書き出す',
    alt: 'MP4 書き出し画面。上限は2 MB、解像度優先、映像は全体再エンコード、音量は50％です。',
    steps: [
      'PC では右上、スマホでは画面下の「書き出し」を押します。容量上限は MB 単位で入力し、画質や解像度の優先度を選びます。上限が不要なら空欄にします。',
      '映像と音声の処理内容を確認して「書き出し開始」を押します。全体を再圧縮する場合は理由を確認し、「全体再エンコードで書き出す」を押します。',
    ],
    tip: '無劣化コピーは元の映像データを使います。Smart Cut は必要な部分だけを再圧縮します。切り抜きでは全体を再圧縮します。',
  },
  {
    id: 'save',
    title: '保存を確認する',
    alt: '書き出し完了の表示と「MP4 を再ダウンロード」リンク。',
    steps: [
      '書き出しが終わると、元のファイル名に「-edit」を付けた MP4 のダウンロードが始まります。この例では「湖畔-edit.mp4」です。元の動画は変更されません。',
      '保存が始まらない場合は、完了画面を閉じる前に「MP4 を再ダウンロード」を押します。保存した動画を開いて映像と音声を確認しましょう。',
    ],
    tip: '容量上限を超えたときは、上限を大きくするか、残す範囲を短くしてもう一度書き出してください。',
  },
]

export function setupGuides(pause: () => void) {
  const manual = document.querySelector<HTMLDialogElement>('#manual')!
  const topic = manual.querySelector<HTMLSelectElement>('#topic')!
  const previous = manual.querySelector<HTMLButtonElement>('#previousPage')!
  const next = manual.querySelector<HTMLButtonElement>('#nextPage')!
  const image = manual.querySelector<HTMLImageElement>('#manualShot')!
  const enlarge = manual.querySelector<HTMLAnchorElement>('#enlarge')!
  const number = manual.querySelector<HTMLElement>('#pageNumber')!

  pages.forEach((page, i) => topic.add(new Option(i + 1 + '　' + page.title, page.id)))
  function show(index: number) {
    const page = pages[index]
    topic.selectedIndex = index
    manual.querySelector('#instructions')!.replaceChildren(
      ...page.steps.map((text) => {
        const li = document.createElement('li')
        li.textContent = text
        return li
      }),
    )
    manual.querySelector('#tip')!.textContent = page.tip
    image.alt = page.alt
    image.src = enlarge.href = './manual/' + page.id + '.png'
    number.textContent = index + 1 + ' / ' + pages.length
    number.setAttribute('aria-label', '全' + pages.length + '章の第' + (index + 1) + '章、' + page.title)
    const moveFocus = index === 0 && document.activeElement === previous
    previous.hidden = index === 0
    next.textContent = index === pages.length - 1 ? '完了' : '次へ'
    if (moveFocus) topic.focus({ preventScroll: true })
    manual.querySelector('.dads-modal-dialog__scroll-area')!.scrollTop = 0
  }
  topic.onchange = () => show(topic.selectedIndex)
  previous.onclick = () => show(topic.selectedIndex - 1)
  next.onclick = () =>
    topic.selectedIndex === pages.length - 1 ? manual.close() : show(topic.selectedIndex + 1)

  for (const button of document.querySelectorAll<HTMLButtonElement>('#guides button')) {
    const guide = document.getElementById(button.getAttribute('aria-controls')!) as HTMLDialogElement
    button.onclick = () => {
      pause()
      if (guide === manual) show(0)
      guide.showModal()
      guide.querySelector('.dads-modal-dialog__scroll-area')!.scrollTop = 0
    }
    guide.querySelector<HTMLButtonElement>('.dads-modal-dialog__close')!.onclick = () => guide.close()
  }
}
