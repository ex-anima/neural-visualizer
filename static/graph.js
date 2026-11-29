const graphColumns = { input: 26, hidden: 50, output: 74 };
const graphNumber = value => Number(value.toPrecision(5)).toString();

function graphDistance(x, y, start, end) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const ratio = Math.max(0, Math.min(1, ((x - start.x) * dx + (y - start.y) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - start.x - ratio * dx, y - start.y - ratio * dy);
}

class NetworkGraph {
  constructor(section, model, side, load) {
    this.model = model;
    this.side = side;
    this.load = load;
    this.request = 0;
    for (const name of ['stage', 'nodes', 'connections', 'output-select', 'edge-select',
      'graph-summary', 'graph-details', 'graph-error']) {
      this[name] = section.querySelector(`[data-${name}]`);
    }
    this.canvas = this.connections;
    this.output = this['output-select'];
    this.edges = this['edge-select'];
    this.output.addEventListener('change', () => this.inspectOutput(Number(this.output.value)));
    this.edges.addEventListener('change', () => this.inspectEdge(this.edges.value === '' ? null : Number(this.edges.value)));
    this.canvas.addEventListener('click', event => this.pickLine(event));
    new ResizeObserver(() => this.drawLines()).observe(this.stage);
  }

  setResult(result) {
    this.request++;
    this.result = result;
    this.output.disabled = false;
    this['graph-error'].hidden = true;
    this.output.replaceChildren(...result.scores.map((entry, index) => new Option(entry.label, index)));
    this.show(result.graph);
  }

  async inspectOutput(index) {
    if (index === this.graph.output_index) return;
    const request = ++this.request;
    this.output.disabled = true;
    this['graph-error'].hidden = true;
    try {
      const graph = index === this.result.selected_index ? this.result.graph : (await this.load(this.side, index)).graph;
      if (request === this.request) this.show(graph);
    } catch (error) {
      if (request !== this.request) return;
      this['graph-error'].textContent = error.message;
      this['graph-error'].hidden = false;
      this.output.value = this.graph.output_index;
    } finally {
      if (request === this.request) this.output.disabled = false;
    }
  }

  layerName(layer, index) {
    if (layer === 'input') return this.model.features[index];
    if (layer === 'hidden') return `H${index + 1}`;
    return this.result.scores[index].label;
  }

  show(graph) {
    const keepNodeFocus = this.nodes.contains(document.activeElement);
    this.graph = graph;
    this.output.value = graph.output_index;
    this.positions = new Map();
    this.nodes.replaceChildren();
    const outputs = this.result.scores.map((entry, index) => ({ index, value: entry.score }));
    const top = [...outputs].sort((a, b) => b.value - a.value).slice(0, 6);
    if (!top.some(node => node.index === graph.output_index)) top.push(outputs[graph.output_index]);
    this.addNodes('input', graph.inputs);
    this.addNodes('hidden', graph.hidden);
    this.addNodes('output', top);
    this.edges.replaceChildren(new Option('표시된 연결 선택', ''), ...graph.edges.map((edge, index) => {
      const layers = edge.layer === 'input' ? ['input', 'hidden'] : ['hidden', 'output'];
      return new Option(`${this.layerName(layers[0], edge.source)} → ${this.layerName(layers[1], edge.target)}`, index);
    }));
    this['graph-summary'].textContent = `기여 기준 · 은닉 노드 ${graph.hidden.length}/${this.model.hidden}개, 연결 ${graph.edges.length}개 표시`;
    this.inspectEdge(null);
    if (keepNodeFocus) this.nodes.querySelector('.network-node.inspected').focus({ preventScroll: true });
  }

  addNodes(layer, items) {
    const range = Math.max(...items.map(entry => Math.abs(entry.value))) || 1;
    for (const [row, entry] of items.entries()) {
      const position = { x: graphColumns[layer], y: items.length === 1 ? 50 : 7 + (86 * row) / (items.length - 1) };
      this.positions.set(`${layer}:${entry.index}`, position);
      const label = this.layerName(layer, entry.index);
      const button = document.createElement('button');
      button.className = `network-node ${layer}`;
      button.type = 'button';
      button.style.left = `${position.x}%`;
      button.style.top = `${position.y}%`;
      button.style.setProperty('--node-level', `${12 + (66 * Math.abs(entry.value)) / range}%`);
      button.title = `${label} · ${entry.value}`;
      button.setAttribute('aria-label', `${label} (${graphNumber(entry.value)})`);
      if (layer === 'output') {
        const inspected = entry.index === this.graph.output_index;
        button.classList.toggle('inspected', inspected);
        button.classList.toggle('winner', entry.index === this.result.selected_index);
        button.setAttribute('aria-pressed', String(inspected));
      } else {
        button.classList.toggle('inactive', entry.value === 0);
      }
      const caption = document.createElement('span');
      caption.className = 'network-node-label';
      caption.textContent = label;
      button.append(caption);
      button.addEventListener('click', () => {
        if (layer === 'output') this.inspectOutput(entry.index);
        else this.inspectNode(layer, entry, label);
      });
      this.nodes.append(button);
    }
  }

  displayDetails(items) {
    this['graph-details'].replaceChildren(...items.flatMap(([label, value]) => {
      const key = document.createElement('dt');
      const detail = document.createElement('dd');
      key.textContent = label;
      detail.textContent = typeof value === 'number' ? graphNumber(value) : value;
      detail.title = String(value);
      return [key, detail];
    }));
  }

  inspectNode(layer, entry, label) {
    this.edge = null;
    this.edges.value = '';
    const items = [[layer === 'hidden' ? '은닉 노드' : '입력 특성', label],
      [layer === 'hidden' ? 'ReLU 활성값' : '현재 입력값', entry.value]];
    if (layer === 'hidden') items.push(['편향', entry.bias]);
    this.displayDetails(items);
    this.drawLines();
  }

  inspectEdge(index) {
    this.edge = index;
    this.edges.value = index === null ? '' : index;
    if (index === null) {
      const current = this.result.scores[this.graph.output_index];
      this.displayDetails([['출력 로짓', current.score], ['출력 편향', this.graph.bias],
        ['나머지 은닉 항 합', this.graph.remaining_contribution]]);
    } else {
      const edge = this.graph.edges[index];
      const contribution = edge.layer === 'input' ? 'ReLU 전 기여' : '출력 로짓 기여';
      this.displayDetails([['가중치', edge.weight], [contribution, edge.contribution]]);
    }
    this.drawLines();
  }

  lines(width, height) {
    const point = (layer, index) => {
      const position = this.positions.get(`${layer}:${index}`);
      return { x: (position.x * width) / 100, y: (position.y * height) / 100 };
    };
    return this.graph.edges.map(edge => edge.layer === 'input'
      ? [point('input', edge.source), point('hidden', edge.target)]
      : [point('hidden', edge.source), point('output', edge.target)]);
  }

  drawLines() {
    if (!this.graph) return;
    const { width, height } = this.stage.getBoundingClientRect();
    if (!width || !height) return;
    this.stage.style.setProperty('--network-label-width', `${Math.max(25, .26 * width - 23)}px`);
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(width * ratio);
    this.canvas.height = Math.round(height * ratio);
    const context = this.canvas.getContext('2d');
    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    const scale = Math.max(...this.graph.edges.map(edge => Math.abs(edge.weight))) || 1;
    const lines = this.lines(width, height);
    const order = this.graph.edges.map((_, index) => index).filter(index => index !== this.edge);
    if (this.edge !== null) order.push(this.edge);
    for (const index of order) {
      const edge = this.graph.edges[index];
      const [start, end] = lines[index];
      context.strokeStyle = edge.weight < 0 ? '#b65422' : edge.weight > 0 ? '#2869ce' : '#8090a0';
      context.globalAlpha = this.edge === null ? .74 : index === this.edge ? 1 : .23;
      context.lineWidth = 0.7 + (2.5 * Math.abs(edge.weight)) / scale;
      context.setLineDash(edge.weight < 0 ? [4, 3] : []);
      context.beginPath();
      context.moveTo(start.x, start.y);
      context.lineTo(end.x, end.y);
      context.stroke();
    }
  }

  pickLine(event) {
    if (!this.graph) return;
    const bounds = this.canvas.getBoundingClientRect();
    const x = event.clientX - bounds.left;
    const y = event.clientY - bounds.top;
    let nearest = null;
    let distance = 8;
    this.lines(bounds.width, bounds.height).forEach(([start, end], index) => {
      const delta = graphDistance(x, y, start, end);
      if (delta < distance) {
        distance = delta;
        nearest = index;
      }
    });
    this.inspectEdge(nearest);
  }
}
