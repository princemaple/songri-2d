import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  afterNextRender,
  computed,
  signal,
  viewChild,
} from '@angular/core';
import {MatButtonModule} from '@angular/material/button';

import type {Engine, Hit, Layer, Layout} from './engine';

type Status = 'empty' | 'loading' | 'ready' | 'failed';

const MODEL_3D = /\.(step|stp|iges|igs|brep|stl|obj|3dm|ifc|fcstd|glb|gltf|3ds|fbx|ply|off|3mf)$/i;
const RATIOS = [1, 2, 4, 5, 8, 10, 20, 25, 50, 100, 150, 200, 500, 1000];

@Component({
  selector: 'app-viewer',
  imports: [MatButtonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './viewer.html',
  styleUrl: './viewer.scss',
  host: {
    class: 'flex min-h-0 flex-1 flex-col',
    '(window:hashchange)': 'loadFromHash()',
    '(window:dragover)': '$event.preventDefault()',
    '(window:drop)': 'onDrop($event)',
  },
})
export class Viewer {
  private host = viewChild.required<ElementRef<HTMLDivElement>>('host');
  private engine?: Engine;

  status = signal<Status>('empty');
  error = signal('');
  is3d = signal(false);
  fileName = signal('');
  layers = signal<Layer[]>([]);
  layouts = signal<Layout[]>([]);
  activeLayout = signal('');
  hits = signal<Hit[] | null>(null);
  truncated = signal(false);

  readonly ratios = RATIOS;
  detectedRatio = signal<number | undefined>(undefined);
  // the user's choice for each layout; without one the detected ratio applies
  private chosenRatios = signal<Record<string, number | undefined>>({});
  chosenRatio = computed(() => this.chosenRatios()[this.activeLayout()]);
  ratio = computed(() => this.chosenRatio() ?? this.detectedRatio() ?? 1);
  metric = signal(true);
  private editingRatio = signal(false);
  customRatio = computed(() => {
    const chosen = this.chosenRatio();
    return this.editingRatio() || (chosen !== undefined && !RATIOS.includes(chosen));
  });

  ready = computed(() => this.status() === 'ready');
  // shown from the start of loading: the engine frames the drawing once, so the canvas must
  // already have its final size by then
  panels = computed(() => this.status() === 'loading' || this.ready());
  allVisible = computed(() => this.layers().every(layer => this.isVisible(layer)));

  constructor() {
    afterNextRender(() => {
      this.loadFromHash();
      this.preload();
    });
  }

  private async preload() {
    try {
      const {preloadWorkers} = await import('./engine');
      await preloadWorkers();
    } catch {
      // opening a drawing tries again and reports the failure
    }
  }

  openFile(input: HTMLInputElement) {
    this.loadFile(input.files?.[0]);
    input.value = '';
  }

  onDrop(event: DragEvent) {
    event.preventDefault();
    this.loadFile(event.dataTransfer?.files[0]);
  }

  private loadFile(file?: File) {
    if (file) {
      this.load(file.name, () => file.arrayBuffer());
    }
  }

  loadFromHash() {
    const url = new URLSearchParams(location.hash.slice(1)).get('file');
    if (!url) {
      return;
    }
    const name = decodeURIComponent(new URL(url, location.href).pathname.split('/').pop() ?? '');
    this.load(name, async () => {
      const response = await fetch(url);
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      return response.arrayBuffer();
    });
  }

  private async load(name: string, read: () => Promise<ArrayBuffer>) {
    if (this.status() === 'loading') {
      return;
    }
    this.fileName.set(name);
    this.layers.set([]);
    this.layouts.set([]);
    this.hits.set(null);
    this.chosenRatios.set({});
    this.is3d.set(MODEL_3D.test(name));
    if (!/\.(dwg|dxf)$/i.test(name)) {
      this.fail(
        this.is3d() ? '这是 3D 模型文件，请用 3D 查看器打开。' : '只支持 DWG 和 DXF 文件。',
      );
      return;
    }
    this.status.set('loading');
    let content: ArrayBuffer;
    try {
      content = await read();
    } catch {
      this.fail('无法下载或读取文件。');
      return;
    }
    try {
      const {Engine} = await import('./engine');
      this.engine ??= new Engine(this.host().nativeElement, layers => this.layers.set(layers));
      if (!(await this.engine.open(name, content))) {
        this.fail('图纸为空、已损坏或格式不受支持。可在 CAD 中另存为 DXF 后重试。');
        return;
      }
      this.layouts.set(this.engine.layouts());
      this.syncLayout();
      this.status.set('ready');
    } catch (error) {
      console.error(error);
      this.fail('打开图纸时出错。可在 CAD 中另存为 DXF 后重试。');
    }
  }

  private fail(message: string) {
    this.error.set(message);
    this.status.set('failed');
  }

  isVisible(layer: Layer) {
    return layer.isOn && !layer.isFrozen;
  }

  toggle(layer: Layer) {
    this.engine!.setLayerVisible(layer, !this.isVisible(layer));
  }

  isolate(layer: Layer) {
    this.engine!.isolateLayer(layer.name);
  }

  showAll() {
    this.engine!.showAllLayers();
  }

  setLayout(id: string) {
    this.engine!.setLayout(id);
    this.syncLayout();
  }

  private syncLayout() {
    this.activeLayout.set(this.engine!.activeLayout());
    this.detectedRatio.set(this.engine!.detectRatio());
    this.editingRatio.set(false);
    this.applyMeasurementFormat();
  }

  selectRatio(value: string) {
    this.editingRatio.set(value === 'custom');
    if (value !== 'custom') {
      this.chooseRatio(value === 'auto' ? undefined : Number(value));
    }
  }

  setCustomRatio(input: HTMLInputElement) {
    const ratio = input.valueAsNumber;
    if (ratio > 0) {
      this.chooseRatio(ratio);
    } else {
      input.value = String(this.ratio());
    }
  }

  private chooseRatio(ratio?: number) {
    this.chosenRatios.update(chosen => ({...chosen, [this.activeLayout()]: ratio}));
    this.applyMeasurementFormat();
  }

  setMetric(metric: boolean) {
    this.metric.set(metric);
    this.applyMeasurementFormat();
  }

  private applyMeasurementFormat() {
    this.engine!.setMeasurementFormat(this.ratio(), this.metric());
  }

  search(query: string) {
    const text = query.trim();
    if (!text) {
      this.hits.set(null);
      return;
    }
    const {hits, truncated} = this.engine!.find(text);
    this.hits.set(hits);
    this.truncated.set(truncated);
    if (hits.length) {
      this.goTo(hits[0]);
    }
  }

  async goTo(hit: Hit) {
    await this.engine!.goTo(hit);
    this.syncLayout();
  }

  fit() {
    this.engine!.fit();
  }

  run(command: Parameters<Engine['run']>[0]) {
    this.engine!.run(command);
  }

  savePng() {
    this.engine!.savePng();
  }
}
