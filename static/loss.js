const lossNumber = new Intl.NumberFormat('ko-KR', { maximumSignificantDigits: 5 });

function formatLoss(value) {
  return value !== 0 && (value < 0.0001 || value >= 10000) ? value.toExponential(3) : lossNumber.format(value);
}

function drawLoss(canvas, record, selected, accent) {
  const { width, height } = canvas.getBoundingClientRect();
  if (width < 95 || height === 0) return;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  const context = canvas.getContext('2d');
  const left = 49;
  const right = width - 13;
  const top = 12;
  const bottom = height - 25;
  const maximum = Math.max(...record.values) || 1;
  const x = epoch => left + (right - left) * epoch / record.epochs;
  const y = value => bottom - (bottom - top) * value / maximum;
  const point = (epoch, value, radius) => {
    context.beginPath();
    context.arc(x(epoch), y(value), radius, 0, 2 * Math.PI);
    context.fill();
  };

  context.scale(ratio, ratio);
  context.font = '10px system-ui';
  context.textBaseline = 'middle';
  context.textAlign = 'right';
  context.fillStyle = '#4c6077';
  context.strokeStyle = '#dfe7ef';
  context.beginPath();
  for (const loss of [0, maximum / 2, maximum]) {
    const row = y(loss);
    context.moveTo(left, row);
    context.lineTo(right, row);
    context.fillText(formatLoss(loss), left - 6, row, left - 10);
  }
  context.stroke();
  context.textBaseline = 'top';
  context.textAlign = 'left';
  context.fillText('0', left, bottom + 5);
  context.textAlign = 'right';
  context.fillText(`${record.epochs} 에폭`, right, bottom + 5);

  context.fillStyle = accent;
  if (record.kind === 'summary') {
    point(0, record.values[0], 3);
    point(record.epochs, record.values[1], 3);
    return;
  }
  context.strokeStyle = accent;
  context.lineWidth = 2;
  context.beginPath();
  context.moveTo(x(0), y(record.values[0]));
  for (let epoch = 1; epoch < record.values.length; epoch++) {
    context.lineTo(x(epoch), y(record.values[epoch]));
  }
  context.stroke();
  point(selected, record.values[selected], 4);
}

function renderLoss(section, record) {
  section.hidden = false;
  const status = section.querySelector('[data-loss-status]');
  if (!record || record.error) {
    status.textContent = record?.error || '학습 기록 없음';
    return;
  }
  const history = record.kind === 'history';
  const canvas = section.querySelector('[data-loss-chart]');
  const slider = section.querySelector('[data-loss-epoch]');
  const selectedLabel = section.querySelector('[data-loss-selected]');
  const initial = record.values[0];
  const final = record.values.at(-1);
  let selected = record.epochs;
  const redraw = () => drawLoss(canvas, record, selected, getComputedStyle(section).getPropertyValue('--accent').trim());
  const describe = () => {
    const value = `에폭 ${selected} · 손실 ${formatLoss(record.values[selected])}`;
    selectedLabel.textContent = value;
    slider.setAttribute('aria-valuetext', value);
  };

  status.textContent = history ? '에폭별 평균 교차 엔트로피' : '시작·종료 값만 있는 학습 요약';
  canvas.setAttribute('aria-label', `${status.textContent}. 시작 손실 ${initial}, ${record.epochs} 에폭 후 손실 ${final}`);
  canvas.hidden = false;
  for (const [key, value] of [['initial', initial], ['final', final]]) {
    const field = section.querySelector(`[data-loss-${key}]`);
    field.textContent = formatLoss(value);
    field.title = String(value);
  }
  section.querySelector('[data-loss-values]').hidden = false;
  if (history) {
    slider.max = record.epochs;
    slider.value = selected;
    describe();
    slider.addEventListener('input', () => {
      selected = slider.valueAsNumber;
      describe();
      redraw();
    });
    section.querySelector('[data-loss-controls]').hidden = false;
  }
  new ResizeObserver(redraw).observe(canvas);
}
