const form = document.querySelector('#observation-form');
const status = document.querySelector('#status');
const runButton = document.querySelector('#run');
const resetButton = document.querySelector('#restore');
const fields = document.querySelector('#observation-fields');
const source = document.querySelector('#observation-source');
const template = document.querySelector('#model-template');
const models = document.querySelector('#models');
const compactRows = 7;
const panels = [];
let session;
let results;
let appliedObservation;

function node(tag, css, value = '') {
  const element = document.createElement(tag);
  element.className = css;
  element.textContent = value;
  return element;
}

function announce(message, error = false) {
  status.textContent = message;
  status.classList.toggle('error', error);
}

function fieldInputs() {
  return Array.from(fields.querySelectorAll('input'));
}

function description(example) {
  if (!example) return '기본값 0 · 모델 입력 순서';
  return `Sandbox 재생 · 시드 ${example.seed} · ${example.tick}틱`;
}

function addFields(features, values) {
  for (const [index, name] of features.entries()) {
    const row = node('div', 'field');
    const input = document.createElement('input');
    input.id = `feature-${index}`;
    input.type = 'number';
    input.step = 'any';
    input.required = true;
    input.value = values[index];
    const label = node('label', '', name);
    label.htmlFor = input.id;
    row.append(label, input);
    fields.append(row);
  }
}

function addPanel(model, index) {
  const card = template.content.firstElementChild.cloneNode(true);
  const text = (target, value) => { card.querySelector(`[data-${target}]`).textContent = value; };
  text('name', model.name);
  text('directory', model.directory);
  text('parameters', `파라미터 ${model.parameters.toLocaleString('ko-KR')}개`);
  text('inputs', model.features.length);
  text('hidden', model.hidden);
  text('outputs', model.outputs);
  const toggle = card.querySelector('[data-toggle]');
  const list = card.querySelector('[data-scores]');
  list.id = `scores-${index}`;
  toggle.setAttribute('aria-controls', list.id);
  const network = new NetworkGraph(card.querySelector('[data-network]'), model, index, (side, output) => getJson('/api/graph', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ observation: appliedObservation, model: side, output }),
  }));
  const panel = { list, toggle, network, decision: card.querySelector('[data-decision]'), expanded: false };
  toggle.addEventListener('click', () => {
    panel.expanded = !panel.expanded;
    drawResults();
  });
  panels.push(panel);
  models.append(card);
  if (typeof renderLoss === 'function') {
    renderLoss(card.querySelector('[data-loss]'), model.training_loss);
  }
}

function scoreRow(entry, chosen, scale) {
  const row = node('li', chosen ? 'score chosen' : 'score');
  const label = node('span', 'score-label', entry.label);
  const track = node('span', 'track');
  track.setAttribute('aria-hidden', 'true');
  const bar = node('span', entry.score < 0 ? 'bar negative' : 'bar');
  bar.style.setProperty('--magnitude', `${(50 * Math.abs(entry.score)) / scale}%`);
  track.append(bar);
  const value = node('span', 'score-value', entry.score.toFixed(4));
  value.title = String(entry.score);
  row.append(label, track, value);
  return row;
}

function drawResults() {
  const allScores = results.flatMap(result => result.scores.map(item => Math.abs(item.score)));
  const scale = Math.max(...allScores) || 1;
  for (const [index, panel] of panels.entries()) {
    const result = results[index];
    panel.decision.textContent = result.decision;
    const ordered = [...result.scores].sort((a, b) => b.score - a.score);
    const visible = panel.expanded ? ordered : ordered.slice(0, compactRows);
    panel.list.replaceChildren(...visible.map(entry => scoreRow(entry, entry.label === result.decision, scale)));
    panel.toggle.hidden = ordered.length <= compactRows;
    panel.toggle.setAttribute('aria-expanded', String(panel.expanded));
    panel.toggle.textContent = panel.expanded ? '상위 점수만 보기' : `전체 ${ordered.length}개 점수 보기`;
  }
}

function showComparison(observation, answers) {
  appliedObservation = observation;
  results = answers;
  drawResults();
  panels.forEach((panel, index) => panel.network.setResult(results[index]));
}

async function getJson(url, options) {
  const response = await fetch(url, options);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Core 추론 결과를 읽을 수 없습니다.');
  return data;
}

async function initialize() {
  try {
    session = await getJson('/api/session');
    addFields(session.models[0].features, session.observation);
    session.models.forEach(addPanel);
    source.textContent = description(session.source);
    document.querySelector('#dashboard').hidden = false;
    showComparison(session.observation, session.results);
    announce('');
  } catch (error) {
    announce(error.message, true);
  }
}

fields.addEventListener('input', () => {
  source.textContent = '편집한 관측';
  announce('입력값을 바꿨습니다. 추론을 실행하면 결과가 갱신됩니다.');
});

resetButton.addEventListener('click', () => {
  fieldInputs().forEach((input, index) => { input.value = session.observation[index]; });
  source.textContent = description(session.source);
  showComparison(session.observation, session.results);
  announce('초기 관측과 추론 결과를 복원했습니다.');
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  const inputs = fieldInputs();
  const observation = inputs.map(input => input.valueAsNumber);
  if (!observation.every(Number.isFinite)) {
    announce('각 입력 특성에 유한한 숫자를 입력하세요.', true);
    return;
  }
  for (const control of [...inputs, runButton, resetButton]) control.disabled = true;
  announce('Core에서 두 모델을 실행하는 중입니다.');
  try {
    const comparison = await getJson('/api/compare', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ observation }),
    });
    showComparison(observation, comparison.results);
    announce('두 모델의 결과를 갱신했습니다.');
  } catch (error) {
    announce(error.message, true);
  } finally {
    for (const control of [...inputs, runButton, resetButton]) control.disabled = false;
  }
});

initialize();
