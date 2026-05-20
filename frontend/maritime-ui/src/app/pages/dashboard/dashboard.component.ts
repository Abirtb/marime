import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import {
  AfterViewInit,
  Component,
  ElementRef,
  OnDestroy,
  ViewChild,
  inject,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Chart, registerables } from 'chart.js';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as L from 'leaflet';
import { Subscription, forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { AuthService } from '../../auth/auth.service';

Chart.register(...registerables);

interface MonthlyPoint {
  monthIndex: number;
  vesselCalls: number;
  cargoThroughputIndex: number;
  lag1Cargo: number;
  targetNextMonthCargo: number | null;
}

interface BestModelResult {
  model: string;
  mae: number;
  rmse: number;
  r2: number;
  cvRmse: number;
  cvR2: number;
  naiveRmse: number;
  beatsNaive: boolean;
  featureColumns: string[];
  target: string;
  trainingRows: number;
  monthlyRows: number;
  lastMonthIndex: number;
  lastKnownCargo: number;
  predictedNextMonthCargo: number;
  note: string;
}

interface OperationalKpis {
  generatedAt: string;
  source: string;
  kpis: {
    totalEscales: number;
    trackedNavires: number;
    merchandiseLines: number;
    merchandiseTypes: number;
    grossWeightKg: number;
    manifestes: number;
    activePorts: number;
  };
}

interface PortCongestion {
  portCode: number;
  portName: string;
  escales: number;
  avgStayHours: number;
  avgWaitingHours: number;
  congestionRate: number;
  mapX: number;
  mapY: number;
}

interface EscalesDashboard {
  source: string;
  kpis: Record<string, number>;
  byPort: Array<Record<string, string | number>>;
  byTypeNavire: Array<Record<string, string | number>>;
  monthly: Array<Record<string, string | number>>;
  tauxOccupation: Array<{ portName: string; tauxOccupationPct: number; nbPostes: number }>;
  hubRepartition: { hubCabotage: number; hubInternational: number; totalEscales: number };
}

interface MarchandisesDashboard {
  source: string;
  kpis: Record<string, number>;
  byOperation: Array<Record<string, string | number>>;
  topFamilles: Array<Record<string, string | number>>;
  byEmballage: Array<Record<string, string | number>>;
}

interface GeographyDashboard {
  source: string;
  portCongestion: PortCongestion[];
  trafficByPort: Array<{ portName: string; nbEscales: number; tonnageKg: number }>;
  trafficByPays: Array<{ pays: string; tonnageKg: number; nbOperations: number }>;
  topPartnerPorts: Array<Record<string, string | number>>;
}

interface VesselCallsResult {
  model: string;
  rmse: number;
  r2: number;
  cv_rmse: number;
  cv_r2: number;
  naive_rmse: number;
  beats_naive: boolean;
  acf1: number;
  theoretical_max_r2: number;
  predicted_next_vessel_calls: number;
  training_rows: number;
}

interface EdaSummary {
  cargo: {
    mean: number; std: number; cv_pct: number; acf1: number; theoretical_max_r2: number;
  };
  vessel_calls: {
    mean: number; std: number; cv_pct: number; acf1: number; theoretical_max_r2: number;
  };
  annual_cargo_by_year: Array<{ year: number; annual_cargo_kg: number }>;
  avg_monthly_cargo_by_month: Array<{ month_number: number; avg_monthly_cargo: number; avg_monthly_calls: number }>;
  monthly_time_series: Array<{ month_index: number; year: number; month_number: number; cargo_throughput_index: number; vessel_calls: number }>;
}

interface FeatureImportanceItem { feature: string; importance: number; }
interface FeatureImportanceGroup { label: string; ranked: FeatureImportanceItem[]; }

interface AvpEntry {
  label: string;
  target: string;
  holdout_actuals: number[];
  holdout_predictions: Record<string, number[]>;
  n_test: number;
}

interface CongestionPrediction {
  portCode: number;
  portName: string;
  model: string;
  r2: number;
  rmse: number;
  currentCongestion: number;
  predictedNext: number;
  trend: 'hausse' | 'baisse' | 'stable';
  history: Array<{ month: number; year: number; label: string; actual: number; predicted: number }>;
}

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './dashboard.component.html',
  styleUrl: './dashboard.component.css',
})
export class DashboardComponent implements AfterViewInit, OnDestroy {
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly router = inject(Router);
  private sub?: Subscription;
  private chartCalls?: Chart;
  private chartCargo?: Chart;
  private chartAvpCargo?: Chart;
  private chartAvpCalls?: Chart;
  private chartAvpCargo2?: Chart;
  private chartAvpCalls2?: Chart;
  private chartFeatImportance?: Chart;
  private chartSeasonal?: Chart;
  private chartYoY?: Chart;
  private chartMarchOp?: Chart;
  private chartMarchDonut?: Chart;
  private chartMarchFamille?: Chart;
  private chartMarchEmballage?: Chart;
  private chartEscType?: Chart;
  private chartEscPort?: Chart;
  private chartEscTrend?: Chart;
  private chartCongHistory?: Chart;
  // Objectif 2 — Infrastructures
  private chartTauxOccupation?: Chart;
  private chartTrafficByPort?: Chart;
  // Objectif 4 — Partenaires
  private chartPays?: Chart;
  private chartHub?: Chart;
  private mlLoaded = false;

  @ViewChild('canvasCalls') canvasCalls?: ElementRef<HTMLCanvasElement>;
  @ViewChild('canvasCargo') canvasCargo?: ElementRef<HTMLCanvasElement>;
  @ViewChild('canvasAvpCargo') canvasAvpCargo?: ElementRef<HTMLCanvasElement>;
  @ViewChild('canvasAvpCalls') canvasAvpCalls?: ElementRef<HTMLCanvasElement>;
  @ViewChild('canvasAvpCargo2') canvasAvpCargo2?: ElementRef<HTMLCanvasElement>;
  @ViewChild('canvasAvpCalls2') canvasAvpCalls2?: ElementRef<HTMLCanvasElement>;
  @ViewChild('canvasFeatImportance') canvasFeatImportance?: ElementRef<HTMLCanvasElement>;
  @ViewChild('canvasSeasonal') canvasSeasonal?: ElementRef<HTMLCanvasElement>;
  @ViewChild('canvasYoY') canvasYoY?: ElementRef<HTMLCanvasElement>;
  @ViewChild('canvasMarchOp') canvasMarchOp?: ElementRef<HTMLCanvasElement>;
  @ViewChild('canvasMarchDonut') canvasMarchDonut?: ElementRef<HTMLCanvasElement>;
  @ViewChild('canvasMarchFamille') canvasMarchFamille?: ElementRef<HTMLCanvasElement>;
  @ViewChild('canvasMarchEmballage') canvasMarchEmballage?: ElementRef<HTMLCanvasElement>;
  @ViewChild('canvasEscType') canvasEscType?: ElementRef<HTMLCanvasElement>;
  @ViewChild('canvasEscPort') canvasEscPort?: ElementRef<HTMLCanvasElement>;
  @ViewChild('canvasEscTrend') canvasEscTrend?: ElementRef<HTMLCanvasElement>;
  @ViewChild('canvasCongHistory') canvasCongHistory?: ElementRef<HTMLCanvasElement>;
  @ViewChild('canvasTauxOccupation') canvasTauxOccupation?: ElementRef<HTMLCanvasElement>;
  @ViewChild('canvasTrafficByPort') canvasTrafficByPort?: ElementRef<HTMLCanvasElement>;
  @ViewChild('canvasPays') canvasPays?: ElementRef<HTMLCanvasElement>;
  @ViewChild('canvasHub') canvasHub?: ElementRef<HTMLCanvasElement>;
  @ViewChild('tunisiaMap') tunisiaMapEl?: ElementRef<HTMLDivElement>;

  private leafletMap?: L.Map;

  // Real GPS coordinates for OMMP ports (WGS-84)
  private readonly portGps: Record<string, [number, number]> = {
    'TUNIS': [36.818, 10.300],
    'GOULETTE': [36.818, 10.300],
    'LA GOULETTE': [36.818, 10.300],
    'RADES': [36.764, 10.276],
    'RADÈS': [36.764, 10.276],
    'BIZERTE': [37.274, 9.874],
    'SFAX': [34.740, 10.760],
    'SOUSSE': [35.826, 10.637],
    'GABES': [33.881, 10.099],
    'GABÈS': [33.881, 10.099],
    'ZARZIS': [33.506, 11.111],
  };

  series: MonthlyPoint[] = [];
  best?: BestModelResult;
  vesselCallsBest?: VesselCallsResult;
  eda?: EdaSummary;
  avp?: AvpEntry[];
  featureImportance?: FeatureImportanceGroup[];
  operations?: OperationalKpis;
  ports: PortCongestion[] = [];
  escales?: EscalesDashboard;
  marchandises?: MarchandisesDashboard;
  geography?: GeographyDashboard;
  congestionPredictions: CongestionPrediction[] = [];
  selectedCongPort = 'La Goulette';
  summary: Record<string, unknown> | null = null;
  loadError: string | null = null;
  activeSection: 'accueil' | 'navires' | 'infrastructures' | 'marchandises' | 'partenaires' | 'prediction' | 'rapports' = 'accueil';
  minMonth = 0;
  maxMonth = 0;
  selectedStartMonth = 0;
  selectedEndMonth = 0;
  selectedPortCode = 'all';
  selectedCongestionLevel = 'all';
  selectedTypeNavire = 'all';
  selectedFamille = 'all';
  selectedOperation = 'all';

  ngAfterViewInit(): void {
    // Load fast endpoints first so UI appears immediately
    this.sub = forkJoin({
      series:       this.http.get<MonthlyPoint[]>('/api/timeseries/monthly').pipe(catchError(() => of([] as MonthlyPoint[]))),
      best:         this.http.get<BestModelResult>('/api/ml/best').pipe(catchError(() => of(null as unknown as BestModelResult))),
      summary:      this.http.get<Record<string, unknown>>('/api/kpis/summary').pipe(catchError(() => of({} as Record<string, unknown>))),
      overview:     this.http.get<Record<string, number | string>>('/api/dashboard/overview').pipe(catchError(() => of({} as Record<string, number | string>))),
      escales:      this.http.get<EscalesDashboard>('/api/dashboard/escales').pipe(catchError(() => of(null as unknown as EscalesDashboard))),
      marchandises: this.http.get<MarchandisesDashboard>('/api/dashboard/marchandises').pipe(catchError(() => of(null as unknown as MarchandisesDashboard))),
    }).subscribe({
      next: ({ series, best, summary, overview, escales, marchandises }) => {
        this.series = series;
        this.best = best;
        this.summary = summary;
        if (overview && Object.keys(overview).length) {
          this.operations = {
            generatedAt: new Date().toISOString(),
            source: String(overview['source'] ?? 'live-sql'),
            kpis: {
              totalEscales:       Number(overview['totalEscales'] ?? 0),
              trackedNavires:     Number(overview['trackedNavires'] ?? 0),
              merchandiseLines:   Number(overview['merchandiseLines'] ?? 0),
              merchandiseTypes:   Number(overview['merchandiseTypes'] ?? 0),
              grossWeightKg:      Number(overview['grossWeightKg'] ?? 0),
              manifestes:         Number(overview['manifestes'] ?? 0),
              activePorts:        Number(overview['activePorts'] ?? 0),
            },
          };
        }
        this.escales = escales;
        this.marchandises = marchandises;
        this.initializeFilters();
        setTimeout(() => {
          this.renderCharts();
          if (this.activeSection === 'marchandises')   this.renderMarchandisesCharts();
          if (this.activeSection === 'navires')         this.renderNaviresCharts();
          if (this.activeSection === 'infrastructures') this.renderInfraCharts();
          if (this.activeSection === 'partenaires')     this.renderPartenairesCharts();
        }, 80);
      },
      error: () => {
        this.loadError = 'Impossible de charger les données. Vérifiez que le backend Spring Boot est démarré sur le port 8080.';
      },
    });

    // Load geography separately (heavy SQL)
    this.http.get<GeographyDashboard>('/api/dashboard/geography')
      .pipe(catchError(() => of(null as unknown as GeographyDashboard)))
      .subscribe(geography => {
        if (geography) {
          this.geography = geography;
          this.ports = geography.portCongestion ?? [];
          const s = this.activeSection;
          if (s === 'accueil')        setTimeout(() => this.initLeafletMap(), 150);
          if (s === 'infrastructures') setTimeout(() => this.renderInfraCharts(), 150);
          if (s === 'partenaires')    setTimeout(() => this.renderPartenairesCharts(), 150);
        }
      });

    // Load ML congestion predictions
    this.http.get<CongestionPrediction[]>('/api/ml/congestion')
      .pipe(catchError(() => of([] as CongestionPrediction[])))
      .subscribe(preds => {
        this.congestionPredictions = preds ?? [];
        if (this.activeSection === 'accueil' && preds.length) {
          setTimeout(() => this.renderCongestionChart(), 100);
        }
      });
  }

  ngOnDestroy(): void {
    this.sub?.unsubscribe();
    this.chartCalls?.destroy();
    this.chartCargo?.destroy();
    this.chartAvpCargo?.destroy();
    this.chartAvpCalls?.destroy();
    this.chartAvpCargo2?.destroy();
    this.chartAvpCalls2?.destroy();
    this.chartFeatImportance?.destroy();
    this.chartSeasonal?.destroy();
    this.chartYoY?.destroy();
    this.chartMarchOp?.destroy();
    this.chartMarchDonut?.destroy();
    this.chartMarchFamille?.destroy();
    this.chartMarchEmballage?.destroy();
    this.chartEscType?.destroy();
    this.chartEscPort?.destroy();
    this.chartEscTrend?.destroy();
    this.chartCongHistory?.destroy();
    this.chartTauxOccupation?.destroy();
    this.chartTrafficByPort?.destroy();
    this.chartPays?.destroy();
    this.chartHub?.destroy();
    this.leafletMap?.remove();
  }

  private initLeafletMap(): void {
    const container = this.tunisiaMapEl?.nativeElement;
    if (!container || !this.ports.length) return;

    if (this.leafletMap) {
      this.leafletMap.remove();
      this.leafletMap = undefined;
    }

    this.leafletMap = L.map(container, {
      center: [34.5, 9.5],
      zoom: 6,
      scrollWheelZoom: false,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
      maxZoom: 18,
    }).addTo(this.leafletMap);

    // Use filteredPorts() so port & congestion filters affect the map
    const visiblePorts = this.filteredPorts();
    for (const port of visiblePorts) {
      const nameUpper = port.portName.toUpperCase();
      const coordKey = Object.keys(this.portGps).find(k => nameUpper.includes(k));
      if (!coordKey) continue;

      const [lat, lng] = this.portGps[coordKey];
      const rate = port.congestionRate;
      const color = rate >= 70 ? '#dc2626' : rate >= 45 ? '#f97316' : '#16a34a';
      const radius = 10 + Math.round(rate / 10);

      L.circleMarker([lat, lng] as L.LatLngExpression, {
        radius,
        fillColor: color,
        color: '#ffffff',
        weight: 2.5,
        fillOpacity: 0.88,
      })
        .addTo(this.leafletMap)
        .bindPopup(
          (() => {
            const pred = this.congestionPredictions.find(p => p.portName.toUpperCase() === nameUpper || nameUpper.includes(p.portName.toUpperCase()));
            const predHtml = pred
              ? `<span style="color:#d90012;font-weight:bold">Prédiction (IA) : ${pred.predictedNext.toFixed(1)} %</span>
                 <span style="font-size:0.82em;color:#555">(${pred.trend === 'hausse' ? '↑ hausse' : pred.trend === 'baisse' ? '↓ baisse' : '→ stable'})</span><br>
                 <span style="font-size:0.78em;color:#888">Modèle : GBM · R² = ${pred.r2.toFixed(2)}</span><br>`
              : '';
            return `<div style="font-family:sans-serif;min-width:180px;line-height:1.6">
               <strong style="font-size:1.05em">${port.portName}</strong><br>
               <span style="color:${color};font-weight:bold">Congestion actuelle : ${rate.toFixed(1)} %</span><br>
               ${predHtml}
               Escales : <b>${port.escales}</b><br>
               Séjour moy. : <b>${port.avgStayHours.toFixed(1)} h</b>
             </div>`;
          })(),
          { maxWidth: 240 }
        );
    }

    setTimeout(() => this.leafletMap?.invalidateSize(), 200);
  }

  switchSection(section: typeof this.activeSection): void {
    this.activeSection = section;
    if (section === 'accueil') {
      setTimeout(() => this.initLeafletMap(), 150);
      setTimeout(() => this.renderCongestionChart(), 200);
    }
    if (section === 'prediction') {
      setTimeout(() => {
        this.renderCharts();
        if (this.mlLoaded) this.renderMlCharts();
      }, 80);
      if (!this.mlLoaded) this.loadMlData();
    }
    if (section === 'marchandises') setTimeout(() => this.renderMarchandisesCharts(), 80);
    if (section === 'navires')       setTimeout(() => this.renderNaviresCharts(), 80);
    if (section === 'infrastructures') setTimeout(() => this.renderInfraCharts(), 80);
    if (section === 'partenaires')   setTimeout(() => this.renderPartenairesCharts(), 80);
  }

  private loadMlData(): void {
    forkJoin({
      vc:  this.http.get<VesselCallsResult>('/api/ml/vessel-calls').pipe(catchError(() => of(null as unknown as VesselCallsResult))),
      eda: this.http.get<EdaSummary>('/api/ml/eda').pipe(catchError(() => of(null as unknown as EdaSummary))),
      avp: this.http.get<AvpEntry[]>('/api/ml/actual-vs-predicted').pipe(catchError(() => of([] as AvpEntry[]))),
      fi:  this.http.get<FeatureImportanceGroup[]>('/api/ml/feature-importance').pipe(catchError(() => of([] as FeatureImportanceGroup[]))),
    }).subscribe(({ vc, eda, avp, fi }) => {
      this.vesselCallsBest = vc;
      this.eda = eda;
      this.avp = avp;
      this.featureImportance = fi;
      this.mlLoaded = true;
      setTimeout(() => this.renderMlCharts(), 80);
    });
  }

  private renderCharts(): void {
    const filtered = this.filteredSeries();
    if (!filtered.length) return;

    // Build month labels like "Jan 2020", "Fév 2020", …
    const monthNames = ['Jan','Fév','Mar','Avr','Mai','Jun','Jul','Aoû','Sep','Oct','Nov','Déc'];
    const startYear = 2020;
    const labels = filtered.map((r) => {
      const idx = Math.round(r.monthIndex);
      const y = startYear + Math.floor(idx / 12);
      const m = idx % 12;
      return `${monthNames[m]} ${y}`;
    });
    const calls  = filtered.map((r) => r.vesselCalls);
    const cargoB = filtered.map((r) => +(r.cargoThroughputIndex / 1e9).toFixed(3));  // billions
    const targetB = filtered.map((r) =>
      r.targetNextMonthCargo != null ? +(r.targetNextMonthCargo / 1e9).toFixed(3) : null
    );

    const ctx1 = this.canvasCalls?.nativeElement;
    const ctx2 = this.canvasCargo?.nativeElement;
    if (!ctx1 || !ctx2) return;

    this.chartCalls?.destroy();
    this.chartCargo?.destroy();

    this.chartCalls = new Chart(ctx1, {
      type: 'line',
      data: {
        labels,
        datasets: [{
          label: 'Escales mensuelles',
          data: calls,
          borderColor: '#1d4ed8',
          backgroundColor: 'rgba(29, 78, 216, 0.15)',
          tension: 0.3,
          fill: true,
          pointRadius: 2,
        }],
      },
      options: {
        responsive: true,
        plugins: { legend: { display: true } },
        scales: {
          x: { title: { display: true, text: 'Mois' }, ticks: { maxTicksLimit: 18, maxRotation: 45 } },
          y: { title: { display: true, text: 'Nombre d\'escales' }, beginAtZero: false },
        },
      },
    });

    this.chartCargo = new Chart(ctx2, {
      type: 'line',
      data: {
        labels,
        datasets: [
          {
            label: 'Cargo observé (Md kg)',
            data: cargoB,
            borderColor: '#047857',
            backgroundColor: 'rgba(4, 120, 87, 0.12)',
            tension: 0.3,
            fill: true,
            pointRadius: 2,
          },
          {
            label: 'Cible mois suivant (Md kg)',
            data: targetB,
            borderColor: '#f97316',
            borderDash: [6, 6],
            tension: 0.3,
            pointRadius: 2,
          },
        ],
      },
      options: {
        responsive: true,
        plugins: { legend: { display: true } },
        scales: {
          x: { title: { display: true, text: 'Mois' }, ticks: { maxTicksLimit: 18, maxRotation: 45 } },
          y: { title: { display: true, text: 'Milliards de kg' }, beginAtZero: false },
        },
      },
    });
  }

  private renderMlCharts(): void {
    this.renderAvpChart();
    this.renderFeatureImportanceChart();
    this.renderSeasonalChart();
    this.renderYoYChart();
  }

  private renderAvpChart(): void {
    if (!this.avp?.length) return;

    const makeAvpChart = (
      canvas: HTMLCanvasElement | undefined,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      entry: any,
      chartRef: { value?: Chart },
      isCargo: boolean,
      title: string,
    ) => {
      if (!canvas || !entry) return;
      chartRef.value?.destroy();
      const actuals = entry['holdout_actuals'] as number[] ?? [];
      const preds   = entry['holdout_predictions'] as Record<string, number[]> ?? {};
      const labels  = (entry['test_labels'] as string[])?.length
        ? entry['test_labels'] as string[]
        : Array.from({ length: actuals.length }, (_, i) => `M${i + 1}`);
      const bestKey = Object.keys(preds).find(k => !['HoltWinters','holt_winters'].includes(k))
        ?? Object.keys(preds)[0] ?? '';
      const toB = (arr: number[]) => isCargo ? arr.map(v => +(v / 1e9).toFixed(3)) : arr;

      chartRef.value = new Chart(canvas, {
        type: 'line',
        data: {
          labels,
          datasets: [
            {
              label: isCargo ? 'Reel (Md kg)' : 'Reel (escales)',
              data: toB(actuals),
              borderColor: '#047857', backgroundColor: 'rgba(4,120,87,0.1)',
              tension: 0.3, fill: true, pointRadius: 4,
            },
            {
              label: `Predit — ${bestKey}`,
              data: toB(preds[bestKey] ?? []),
              borderColor: '#f97316', borderDash: [5, 5],
              tension: 0.3, pointRadius: 4,
            },
          ],
        },
        options: {
          responsive: true,
          plugins: {
            legend: { display: true },
            title: { display: true, text: title },
          },
          scales: {
            y: { title: { display: true, text: isCargo ? 'Milliards kg' : 'Escales' } },
            x: { ticks: { maxRotation: 45 } },
          },
        },
      });
    };

    // Approche 1 — Train 2020-2022 / Test 2023-2024
    const cA1 = this.avp.find(a => a['label'] === 'cargo');
    const vA1 = this.avp.find(a => a['label'] === 'vessel_calls');
    const r1c: { value?: Chart } = { value: this.chartAvpCargo };
    makeAvpChart(this.canvasAvpCargo?.nativeElement, cA1, r1c, true,
      'Cargo : Reel vs Predit — Approche 1 (train 2020-2022 / test 2023-2024)');
    this.chartAvpCargo = r1c.value;

    const r1v: { value?: Chart } = { value: this.chartAvpCalls };
    makeAvpChart(this.canvasAvpCalls?.nativeElement, vA1, r1v, false,
      'Escales : Reel vs Predit — Approche 1 (train 2020-2022 / test 2023-2024)');
    this.chartAvpCalls = r1v.value;

    // Approche 2 — Train 2023-2024 / Test 2025
    const cA2 = this.avp.find(a => a['label'] === 'cargo_postcovid');
    const vA2 = this.avp.find(a => a['label'] === 'vessel_calls_postcovid');
    const r2c: { value?: Chart } = { value: this.chartAvpCargo2 };
    makeAvpChart(this.canvasAvpCargo2?.nativeElement, cA2, r2c, true,
      'Cargo : Reel vs Predit — Approche 2 (train 2023-2024 / test 2025)');
    this.chartAvpCargo2 = r2c.value;

    const r2v: { value?: Chart } = { value: this.chartAvpCalls2 };
    makeAvpChart(this.canvasAvpCalls2?.nativeElement, vA2, r2v, false,
      'Escales : Reel vs Predit — Approche 2 (train 2023-2024 / test 2025)');
    this.chartAvpCalls2 = r2v.value;
  }

  private renderFeatureImportanceChart(): void {
    const ctx = this.canvasFeatImportance?.nativeElement;
    if (!ctx || !this.featureImportance?.length) return;
    const cargoFi = this.featureImportance.find(g => g.label === 'cargo');
    if (!cargoFi?.ranked?.length) return;
    const top10 = cargoFi.ranked.slice(0, 10);
    this.chartFeatImportance?.destroy();
    this.chartFeatImportance = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: top10.map(r => r.feature),
        datasets: [{
          label: 'Importance (Random Forest)',
          data: top10.map(r => r.importance),
          backgroundColor: top10.map((_, i) => `hsl(${200 + i * 12}, 70%, ${45 + i * 2}%)`),
        }],
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        plugins: { legend: { display: false }, title: { display: true, text: 'Top 10 variables importantes (cargo)' } },
        scales: { x: { title: { display: true, text: 'Importance' } } },
      },
    });
  }

  private renderSeasonalChart(): void {
    const ctx = this.canvasSeasonal?.nativeElement;
    if (!ctx || !this.eda?.avg_monthly_cargo_by_month?.length) return;
    const monthNames = ['Jan','Fév','Mar','Avr','Mai','Jun','Jul','Aoû','Sep','Oct','Nov','Déc'];
    const sorted = [...this.eda.avg_monthly_cargo_by_month].sort((a, b) => a.month_number - b.month_number);
    this.chartSeasonal?.destroy();
    this.chartSeasonal = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: sorted.map(r => monthNames[r.month_number - 1]),
        datasets: [
          {
            label: 'Cargo moyen (Md kg)',
            data: sorted.map(r => +(r.avg_monthly_cargo / 1e9).toFixed(3)),
            backgroundColor: 'rgba(4,120,87,0.72)',
            yAxisID: 'y',
          },
          {
            label: 'Escales moyennes',
            data: sorted.map(r => r.avg_monthly_calls),
            type: 'line' as const,
            borderColor: '#1d4ed8',
            backgroundColor: 'rgba(29,78,216,0.12)',
            tension: 0.35,
            yAxisID: 'y2',
            pointRadius: 4,
          },
        ],
      },
      options: {
        responsive: true,
        plugins: { legend: { display: true, position: 'top' } },
        scales: {
          y:  { title: { display: true, text: 'Milliards kg' }, position: 'left', beginAtZero: false },
          y2: { title: { display: true, text: 'Escales' }, position: 'right', grid: { drawOnChartArea: false } },
        },
      },
    });
  }

  private renderYoYChart(): void {
    const ctx = this.canvasYoY?.nativeElement;
    if (!ctx || !this.eda?.annual_cargo_by_year?.length) return;
    const entries = [...this.eda.annual_cargo_by_year].sort((a, b) => a.year - b.year);
    this.chartYoY?.destroy();
    this.chartYoY = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: entries.map(r => String(r.year)),
        datasets: [{
          label: 'Cargo annuel (Md kg)',
          data: entries.map(r => +(r.annual_cargo_kg / 1e9).toFixed(2)),
          backgroundColor: entries.map((_, i) => `hsl(${210 + i * 18}, 65%, ${42 + i * 4}%)`),
          borderRadius: 6,
        }],
      },
      options: {
        responsive: true,
        plugins: { legend: { display: false } },
        scales: {
          y: { title: { display: true, text: 'Milliards kg' }, beginAtZero: false },
        },
      },
    });
  }

  selectCongPort(name: string): void {
    this.selectedCongPort = name;
    setTimeout(() => this.renderCongestionChart(), 50);
  }

  selectedPortPred(): CongestionPrediction | undefined {
    return this.congestionPredictions.find(p => p.portName === this.selectedCongPort)
        ?? this.congestionPredictions[0];
  }

  private renderCongestionChart(): void {
    const ctx = this.canvasCongHistory?.nativeElement;
    if (!ctx || !this.congestionPredictions.length) return;

    const port = this.congestionPredictions.find(p => p.portName === this.selectedCongPort)
              ?? this.congestionPredictions[0];
    if (!port) return;

    const labels   = port.history.map(h => h.label);
    const actual   = port.history.map(h => h.actual);
    const predicted = port.history.map(h => h.predicted ?? null);

    this.chartCongHistory?.destroy();
    this.chartCongHistory = new Chart(ctx, {
      type: 'line',
      data: {
        labels,
        datasets: [
          {
            label: 'Congestion réelle (%)',
            data: actual,
            borderColor: '#1d4ed8',
            backgroundColor: 'rgba(29,78,216,0.08)',
            tension: 0.3,
            fill: true,
            pointRadius: 2,
          },
          {
            label: 'Prédiction GBM (%)',
            data: predicted,
            borderColor: '#d90012',
            borderDash: [5, 4],
            tension: 0.3,
            pointRadius: 2,
            borderWidth: 2,
          },
        ],
      },
      options: {
        responsive: true,
        plugins: {
          legend: { display: true, position: 'top' },
          tooltip: { mode: 'index', intersect: false },
        },
        scales: {
          x: { ticks: { maxTicksLimit: 12, maxRotation: 45 } },
          y: {
            min: 0, max: 100,
            title: { display: true, text: 'Taux de congestion (%)' },
            ticks: { callback: (v) => v + '%' },
          },
        },
      },
    });
  }

  private renderNaviresCharts(): void {
    if (!this.escales) return;
    const palette = ['#0b1f4a','#1d4ed8','#047857','#d90012','#d97706','#7c3aed','#0891b2','#be185d','#15803d','#b45309'];

    // Chart 1 — Donut by ship type
    const ctxType = this.canvasEscType?.nativeElement;
    if (ctxType) {
      this.chartEscType?.destroy();
      const types = this.filteredTypeNavires().slice(0, 8);
      this.chartEscType = new Chart(ctxType, {
        type: 'doughnut',
        data: {
          labels: types.map(r => String(r['typeNavire'])),
          datasets: [{
            data: types.map(r => +r['escales']),
            backgroundColor: palette,
            hoverOffset: 12,
          }],
        },
        options: {
          responsive: true,
          cutout: '58%',
          plugins: {
            legend: { position: 'right', labels: { font: { size: 11 } } },
            tooltip: {
              callbacks: {
                label: (ctx) => {
                  const total = (ctx.dataset.data as number[]).reduce((a, b) => a + b, 0);
                  const pct = total ? ((ctx.parsed / total) * 100).toFixed(1) : '0';
                  return ` ${ctx.label}: ${ctx.parsed.toLocaleString('fr-FR')} (${pct}%)`;
                },
              },
            },
          },
        },
      });
    }

    // Chart 2 — Horizontal bar by port
    const ctxPort = this.canvasEscPort?.nativeElement;
    if (ctxPort) {
      this.chartEscPort?.destroy();
      const ports = (this.escales.byPort ?? []).slice(0, 8);
      const maxVal = Math.max(...ports.map(r => +r['escales']), 1);
      this.chartEscPort = new Chart(ctxPort, {
        type: 'bar',
        data: {
          labels: ports.map(r => String(r['portName'])),
          datasets: [{
            label: 'Escales',
            data: ports.map(r => +r['escales']),
            backgroundColor: ports.map((_, i) => `hsl(${215 + i * 14}, 65%, ${38 + i * 4}%)`),
            borderRadius: 6,
          }],
        },
        options: {
          indexAxis: 'y',
          responsive: true,
          plugins: { legend: { display: false } },
          scales: {
            x: { title: { display: true, text: 'Nombre d\'escales' }, beginAtZero: true, max: Math.ceil(maxVal * 1.1) },
          },
        },
      });
    }

    // Chart 3 — Monthly trend from series data
    const ctxTrend = this.canvasEscTrend?.nativeElement;
    if (ctxTrend && this.series.length) {
      this.chartEscTrend?.destroy();
      const monthNames = ['Jan','Fév','Mar','Avr','Mai','Jun','Jul','Aoû','Sep','Oct','Nov','Déc'];
      const startYear = 2020;
      const data = this.series.slice(0, 72);
      const labels = data.map(r => {
        const idx = Math.round(r.monthIndex);
        const y = startYear + Math.floor(idx / 12);
        const m = idx % 12;
        return `${monthNames[m]} ${y}`;
      });
      this.chartEscTrend = new Chart(ctxTrend, {
        type: 'line',
        data: {
          labels,
          datasets: [{
            label: 'Escales mensuelles',
            data: data.map(r => r.vesselCalls),
            borderColor: '#1d4ed8',
            backgroundColor: 'rgba(29,78,216,0.08)',
            tension: 0.3,
            fill: true,
            pointRadius: 2,
          }],
        },
        options: {
          responsive: true,
          plugins: { legend: { display: false } },
          scales: {
            x: { ticks: { maxTicksLimit: 12, maxRotation: 45 } },
            y: { title: { display: true, text: 'Escales / mois' }, beginAtZero: false },
          },
        },
      });
    }
  }

  private renderMarchandisesCharts(): void {
    if (!this.marchandises) return;

    const palette = ['#0b1f4a', '#1d4ed8', '#047857', '#d90012', '#d97706', '#7c3aed', '#0891b2', '#be185d', '#15803d', '#b45309'];

    // Chart 1 — Tonnage par opération (bar)
    const ctxOp = this.canvasMarchOp?.nativeElement;
    if (ctxOp) {
      this.chartMarchOp?.destroy();
      const ops = this.filteredOperations();
      this.chartMarchOp = new Chart(ctxOp, {
        type: 'bar',
        data: {
          labels: ops.map(r => String(r['operation'])),
          datasets: [{
            label: 'Tonnage (Md kg)',
            data: ops.map(r => +(+r['tonnageKg'] / 1e9).toFixed(3)),
            backgroundColor: palette,
          }],
        },
        options: {
          responsive: true,
          plugins: { legend: { display: false } },
          scales: {
            y: { title: { display: true, text: 'Milliards kg' }, beginAtZero: true },
            x: { ticks: { maxRotation: 20 } },
          },
        },
      });
    }

    // Chart 2 — Donut Import / Export / Transit
    const ctxDonut = this.canvasMarchDonut?.nativeElement;
    if (ctxDonut) {
      this.chartMarchDonut?.destroy();
      const ops = this.marchandises.byOperation ?? [];
      this.chartMarchDonut = new Chart(ctxDonut, {
        type: 'doughnut',
        data: {
          labels: ops.map(r => String(r['operation'])),
          datasets: [{
            data: ops.map(r => +r['tonnageKg']),
            backgroundColor: palette,
            hoverOffset: 12,
          }],
        },
        options: {
          responsive: true,
          cutout: '60%',
          plugins: {
            legend: { position: 'bottom' },
            tooltip: {
              callbacks: {
                label: (ctx) => {
                  const total = (ctx.dataset.data as number[]).reduce((a, b) => a + b, 0);
                  const pct = total ? ((ctx.parsed / total) * 100).toFixed(1) : '0';
                  return ` ${ctx.label}: ${pct}%`;
                },
              },
            },
          },
        },
      });
    }

    // Chart 3 — Top familles NSH (horizontal bar)
    const ctxFam = this.canvasMarchFamille?.nativeElement;
    if (ctxFam) {
      this.chartMarchFamille?.destroy();
      const fams = this.filteredFamilles().slice(0, 10);
      this.chartMarchFamille = new Chart(ctxFam, {
        type: 'bar',
        data: {
          labels: fams.map(r => String(r['famille'])),
          datasets: [{
            label: 'Tonnage (Md kg)',
            data: fams.map(r => +(+r['tonnageKg'] / 1e9).toFixed(3)),
            backgroundColor: fams.map((_, i) => palette[i % palette.length]),
          }],
        },
        options: {
          indexAxis: 'y',
          responsive: true,
          plugins: { legend: { display: false } },
          scales: {
            x: { title: { display: true, text: 'Milliards kg' }, beginAtZero: true },
          },
        },
      });
    }

    // Chart 4 — Emballage (bar)
    const ctxEmb = this.canvasMarchEmballage?.nativeElement;
    if (ctxEmb) {
      this.chartMarchEmballage?.destroy();
      const embs = (this.marchandises.byEmballage ?? []).slice(0, 8);
      this.chartMarchEmballage = new Chart(ctxEmb, {
        type: 'bar',
        data: {
          labels: embs.map(r => String(r['emballage'])),
          datasets: [{
            label: 'Tonnage (Md kg)',
            data: embs.map(r => +(+r['tonnageKg'] / 1e9).toFixed(3)),
            backgroundColor: embs.map((_, i) => `hsl(${210 + i * 22}, 65%, ${40 + i * 3}%)`),
          }],
        },
        options: {
          responsive: true,
          plugins: { legend: { display: false } },
          scales: {
            y: { title: { display: true, text: 'Milliards kg' }, beginAtZero: true },
            x: { ticks: { maxRotation: 30 } },
          },
        },
      });
    }
  }

  // ── Objectif 2 — Infrastructures portuaires ──────────────────────────────

  private renderInfraCharts(): void {
    const palette = ['#0b1f4a','#1d4ed8','#047857','#d90012','#d97706','#7c3aed','#0891b2'];

    // KPI 5 — Taux d'occupation par port
    const ctxTaux = this.canvasTauxOccupation?.nativeElement;
    if (ctxTaux && this.escales?.tauxOccupation?.length) {
      this.chartTauxOccupation?.destroy();
      const data = this.escales.tauxOccupation;
      this.chartTauxOccupation = new Chart(ctxTaux, {
        type: 'bar',
        data: {
          labels: data.map(r => r.portName.replace('PORT DE ', '').replace('PORT DU ', '')),
          datasets: [{
            label: 'Taux d\'occupation (%)',
            data: data.map(r => r.tauxOccupationPct),
            backgroundColor: data.map((_, i) => palette[i % palette.length]),
            borderRadius: 6,
          }],
        },
        options: {
          responsive: true,
          plugins: {
            legend: { display: false },
            tooltip: { callbacks: { label: (c) => ` ${(c.parsed.y as number).toFixed(1)} %` } },
          },
          scales: {
            y: { title: { display: true, text: '%' }, min: 0, max: 100,
                 ticks: { callback: v => v + '%' } },
          },
        },
      });
    }

    // KPI 6 — Trafic par port : escales + tonnage
    const ctxPort = this.canvasTrafficByPort?.nativeElement;
    if (ctxPort && this.geography?.trafficByPort?.length) {
      this.chartTrafficByPort?.destroy();
      const data = this.geography.trafficByPort;
      this.chartTrafficByPort = new Chart(ctxPort, {
        type: 'bar',
        data: {
          labels: data.map(r => r.portName.replace('PORT DE ', '').replace('PORT DU ', '')),
          datasets: [
            {
              label: 'Escales',
              data: data.map(r => r.nbEscales),
              backgroundColor: 'rgba(29,78,216,0.75)',
              borderRadius: 4,
              yAxisID: 'y',
            },
            {
              label: 'Tonnage (M kg)',
              data: data.map(r => +(r.tonnageKg / 1e6).toFixed(1)),
              backgroundColor: 'rgba(4,120,87,0.75)',
              borderRadius: 4,
              yAxisID: 'y2',
            },
          ],
        },
        options: {
          responsive: true,
          plugins: { legend: { display: true, position: 'top' } },
          scales: {
            y:  { title: { display: true, text: 'Escales' }, position: 'left', beginAtZero: true },
            y2: { title: { display: true, text: 'Tonnes (M kg)' }, position: 'right',
                  beginAtZero: true, grid: { drawOnChartArea: false } },
          },
        },
      });
    }
  }

  // ── Objectif 4 — Partenaires commerciaux ─────────────────────────────────

  private renderPartenairesCharts(): void {
    // KPI 13 — Trafic par pays partenaire
    const ctxPays = this.canvasPays?.nativeElement;
    if (ctxPays && this.geography?.trafficByPays?.length) {
      this.chartPays?.destroy();
      const data = this.geography.trafficByPays.slice(0, 12);
      this.chartPays = new Chart(ctxPays, {
        type: 'bar',
        data: {
          labels: data.map(r => r.pays),
          datasets: [{
            label: 'Tonnage (M kg)',
            data: data.map(r => +(r.tonnageKg / 1e6).toFixed(1)),
            backgroundColor: data.map((_, i) => `hsl(${210 + i * 14}, 62%, ${40 + i * 2}%)`),
            borderRadius: 5,
          }],
        },
        options: {
          indexAxis: 'y',
          responsive: true,
          plugins: { legend: { display: false } },
          scales: { x: { title: { display: true, text: 'Millions de kg' }, beginAtZero: true } },
        },
      });
    }

    // KPI 14 — Répartition hub : cabotage vs international
    const ctxHub = this.canvasHub?.nativeElement;
    if (ctxHub && this.escales?.hubRepartition) {
      this.chartHub?.destroy();
      const hub = this.escales.hubRepartition;
      this.chartHub = new Chart(ctxHub, {
        type: 'doughnut',
        data: {
          labels: ['International', 'Cabotage'],
          datasets: [{
            data: [hub.hubInternational, hub.hubCabotage],
            backgroundColor: ['#1d4ed8', '#d97706'],
            hoverOffset: 14,
          }],
        },
        options: {
          responsive: true,
          cutout: '58%',
          plugins: {
            legend: { position: 'bottom' },
            tooltip: {
              callbacks: {
                label: (ctx) => {
                  const total = hub.totalEscales;
                  const pct = total ? ((ctx.parsed / total) * 100).toFixed(1) : '0';
                  return ` ${ctx.label}: ${(ctx.parsed as number).toLocaleString('fr-FR')} escales (${pct}%)`;
                },
              },
            },
          },
        },
      });
    }
  }

  username(): string {
    return this.auth.username() ?? 'user';
  }

  signOut(): void {
    this.auth.logout();
    this.router.navigateByUrl('/login');
  }

  formatNumber(value: unknown, digits = 0): string {
    const n = Number(value ?? 0);
    return new Intl.NumberFormat('fr-FR', {
      maximumFractionDigits: digits,
    }).format(n);
  }

  formatTonnage(value: unknown): string {
    const n = Number(value ?? 0);
    if (n >= 1e9) return (n / 1e9).toFixed(2) + ' Md kg';
    if (n >= 1e6) return (n / 1e6).toFixed(1) + ' M kg';
    return new Intl.NumberFormat('fr-FR').format(Math.round(n)) + ' kg';
  }

  topCongestedPorts(): PortCongestion[] {
    return this.filteredPorts()
      .sort((a, b) => b.congestionRate - a.congestionRate)
      .slice(0, 4);
  }

  congestionClass(rate: number): string {
    if (rate >= 70) return 'high';
    if (rate >= 45) return 'medium';
    return 'low';
  }

  filteredSeries(): MonthlyPoint[] {
    return this.series.filter(
      (row) =>
        row.monthIndex >= Number(this.selectedStartMonth) &&
        row.monthIndex <= Number(this.selectedEndMonth)
    );
  }

  filteredPorts(): PortCongestion[] {
    return this.ports.filter((port) => {
      const matchesPort =
        this.selectedPortCode === 'all' || String(port.portCode) === this.selectedPortCode;
      const matchesCongestion =
        this.selectedCongestionLevel === 'all' ||
        this.congestionClass(port.congestionRate) === this.selectedCongestionLevel;
      return matchesPort && matchesCongestion;
    });
  }

  applyFilters(): void {
    const s = this.activeSection;
    if (s === 'prediction')      setTimeout(() => this.renderCharts(), 50);
    else if (s === 'accueil')    setTimeout(() => this.initLeafletMap(), 50);
    else if (s === 'marchandises')   setTimeout(() => this.renderMarchandisesCharts(), 50);
    else if (s === 'navires')        setTimeout(() => this.renderNaviresCharts(), 50);
    else if (s === 'infrastructures') setTimeout(() => this.renderInfraCharts(), 50);
    else if (s === 'partenaires')    setTimeout(() => this.renderPartenairesCharts(), 50);
  }

  resetFilters(): void {
    this.selectedStartMonth = this.minMonth;
    this.selectedEndMonth = this.maxMonth;
    this.selectedPortCode = 'all';
    this.selectedCongestionLevel = 'all';
    this.selectedTypeNavire = 'all';
    this.selectedFamille = 'all';
    this.selectedOperation = 'all';
    this.applyFilters();
  }

  // PDF-safe number formatter — Helvetica cannot render French thin-space (\u202f)
  private pdfNum(value: unknown, decimals = 0): string {
    const n = Number(value ?? 0);
    if (isNaN(n)) return '—';
    const parts = n.toFixed(decimals).split('.');
    parts[0] = parts[0].replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
    return decimals > 0 ? parts.join('.') : parts[0];
  }

  private pdfTonnage(kg: unknown): string {
    const n = Number(kg ?? 0);
    if (isNaN(n) || n === 0) return '—';
    if (n >= 1e12) return (n / 1e12).toFixed(2) + ' Bd kg';
    if (n >= 1e9)  return (n / 1e9).toFixed(2) + ' Md kg';
    if (n >= 1e6)  return (n / 1e6).toFixed(1) + ' M kg';
    return this.pdfNum(n) + ' kg';
  }

  exportPdf(): void {
    const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const margin = 14;
    const col1 = margin;
    const col2 = pageW / 2 + 4;
    const colW = pageW / 2 - margin - 4;
    let y = 0;

    const navy = [11, 31, 74] as [number, number, number];
    const blue = [29, 78, 216] as [number, number, number];
    const red  = [217, 0, 18] as [number, number, number];
    const gray = [100, 116, 139] as [number, number, number];
    const lightBg = [248, 250, 252] as [number, number, number];

    const addHeader = (pageNum: number) => {
      doc.setFillColor(...navy);
      doc.rect(0, 0, pageW, 18, 'F');
      doc.setFillColor(...red);
      doc.rect(0, 18, pageW, 2, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFontSize(11);
      doc.setFont('helvetica', 'bold');
      doc.text('OMMP — Plateforme Décisionnelle Maritime', margin, 11);
      doc.setFontSize(8);
      doc.setFont('helvetica', 'normal');
      doc.text(`Rapport Analytique — ${new Date().toLocaleDateString('fr-FR', { year: 'numeric', month: 'long', day: 'numeric' })}`, pageW - margin, 11, { align: 'right' });
      doc.setTextColor(...gray);
      doc.setFontSize(7);
      doc.text(`Page ${pageNum}`, pageW - margin, pageH - 6, { align: 'right' });
      doc.text('Confidentiel — Usage interne', margin, pageH - 6);
    };

    const sectionTitle = (title: string, curY: number): number => {
      if (curY > pageH - 40) { doc.addPage(); addHeader(doc.getNumberOfPages()); curY = 26; }
      doc.setFillColor(...navy);
      doc.roundedRect(margin, curY, pageW - margin * 2, 8, 2, 2, 'F');
      doc.setTextColor(255, 255, 255);
      doc.setFontSize(9);
      doc.setFont('helvetica', 'bold');
      doc.text(title.toUpperCase(), margin + 4, curY + 5.5);
      doc.setTextColor(30, 30, 30);
      return curY + 12;
    };

    const kpiBox = (label: string, value: string, x: number, curY: number, w: number, accent?: [number,number,number]): number => {
      doc.setFillColor(...lightBg);
      doc.roundedRect(x, curY, w, 16, 2, 2, 'F');
      doc.setDrawColor(...(accent ?? blue));
      doc.setLineWidth(0.5);
      doc.roundedRect(x, curY, w, 16, 2, 2, 'S');
      doc.setFillColor(...(accent ?? blue));
      doc.roundedRect(x, curY, 2, 16, 1, 1, 'F');
      doc.setTextColor(...gray);
      doc.setFontSize(7);
      doc.setFont('helvetica', 'normal');
      doc.text(label, x + 5, curY + 5.5);
      doc.setTextColor(...navy);
      doc.setFontSize(10);
      doc.setFont('helvetica', 'bold');
      doc.text(value, x + 5, curY + 13);
      return curY + 18;
    };

    // ── PAGE 1 : Cover ─────────────────────────────────────────────────────
    doc.setFillColor(...navy);
    doc.rect(0, 0, pageW, 80, 'F');
    doc.setFillColor(...red);
    doc.rect(0, 80, pageW, 3, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(22);
    doc.setFont('helvetica', 'bold');
    doc.text('Rapport Analytique', pageW / 2, 38, { align: 'center' });
    doc.setFontSize(13);
    doc.setFont('helvetica', 'normal');
    doc.text('Trafic Maritime Tunisien', pageW / 2, 50, { align: 'center' });
    doc.setFontSize(9);
    doc.setTextColor(180, 200, 240);
    doc.text('Office de la Marine Marchande et des Ports (OMMP)', pageW / 2, 62, { align: 'center' });

    y = 96;
    doc.setTextColor(...navy);
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.text('Informations du rapport', margin, y); y += 6;

    const infoRows = [
      ['Source des données', 'SQL Server — dw_OMMP_OP (schéma en étoile)'],
      ['Pipeline ETL', 'Bronze -> Silver -> Gold'],
      ['Période d\'analyse', 'Janvier 2020 – Décembre 2025'],
      ['Modèles ML', 'Random Forest, GBM, XGBoost, Ensemble'],
      ['Date de génération', new Date().toLocaleDateString('fr-FR', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })],
    ];
    autoTable(doc, {
      startY: y,
      head: [],
      body: infoRows,
      margin: { left: margin, right: margin },
      styles: { fontSize: 9, cellPadding: 3 },
      columnStyles: { 0: { fontStyle: 'bold', textColor: navy, cellWidth: 55 }, 1: { textColor: [40, 40, 40] } },
      theme: 'plain',
      alternateRowStyles: { fillColor: lightBg },
    });
    y = (doc as any).lastAutoTable.finalY + 14;

    // Global KPIs summary boxes
    const ov = this.summary as any ?? {};
    const totalEsc = this.escales?.kpis?.['totalEscales'] ?? ov['totalEscales'] ?? 0;
    const totalTon = this.marchandises?.kpis?.['totalTonnageKg'] ?? 0;
    const avgDur   = this.escales?.kpis?.['avgEscaleHours'] ?? 0;
    const avgWait  = this.escales?.kpis?.['avgWaitingHours'] ?? 0;

    doc.setTextColor(...navy);
    doc.setFontSize(10);
    doc.setFont('helvetica', 'bold');
    doc.text('Indicateurs clés globaux', margin, y); y += 6;

    const bw = (pageW - margin * 2 - 9) / 4;
    kpiBox('Escales totales', this.pdfNum(totalEsc), margin, y, bw, navy);
    kpiBox('Tonnage total', this.pdfTonnage(totalTon), margin + bw + 3, y, bw, blue);
    kpiBox('Duree moy. escale', `${Number(avgDur).toFixed(1)} h`, margin + (bw + 3) * 2, y, bw, [4,120,87]);
    kpiBox('Attente moy. rade', `${Number(avgWait).toFixed(1)} h`, margin + (bw + 3) * 3, y, bw, red);
    y += 22;

    // ── PAGE 2 : Objectif 1 — Navires ──────────────────────────────────────
    doc.addPage();
    addHeader(2);
    y = 26;
    y = sectionTitle('Objectif 1 — Trafic des navires', y);

    const escKpis = [
      ['ICP 1 — Total escales', this.pdfNum(this.escales?.kpis?.['totalEscales'])],
      ['ICP 2 — Duree moy. escale (h)', Number(this.escales?.kpis?.['avgEscaleHours'] ?? 0).toFixed(1)],
      ['ICP 3 — Attente moy. rade (h)', Number(this.escales?.kpis?.['avgWaitingHours'] ?? 0).toFixed(1)],
      ['ICP 4 — Taux cabotage (%)', Number(this.escales?.kpis?.['cabotageRate'] ?? 0).toFixed(1) + ' %'],
    ];
    autoTable(doc, {
      startY: y, head: [['Indicateur', 'Valeur']], body: escKpis,
      margin: { left: margin, right: margin },
      styles: { fontSize: 9, cellPadding: 3 },
      headStyles: { fillColor: navy, textColor: 255, fontStyle: 'bold' },
      alternateRowStyles: { fillColor: lightBg }, theme: 'grid',
    });
    y = (doc as any).lastAutoTable.finalY + 10;

    if (this.escales?.byPort?.length) {
      y = sectionTitle('Escales par port', y);
      autoTable(doc, {
        startY: y,
        head: [['Port', 'Nb Escales', 'Durée moy (h)']],
        body: this.escales.byPort.map((r: any) => [r.portName ?? '', this.pdfNum(r.escales ?? 0), '—']),
        margin: { left: margin, right: margin },
        styles: { fontSize: 8.5, cellPadding: 3 },
        headStyles: { fillColor: blue, textColor: 255 },
        alternateRowStyles: { fillColor: lightBg }, theme: 'grid',
      });
      y = (doc as any).lastAutoTable.finalY + 10;
    }

    if (this.escales?.byTypeNavire?.length) {
      y = sectionTitle('Répartition par type de navire', y);
      autoTable(doc, {
        startY: y,
        head: [['Type de navire', 'Nb Escales']],
        body: this.escales.byTypeNavire.map((r: any) => [r.typeNavire ?? '', this.pdfNum(r.escales ?? 0)]),
        margin: { left: margin, right: margin },
        styles: { fontSize: 8.5, cellPadding: 3 },
        headStyles: { fillColor: blue, textColor: 255 },
        alternateRowStyles: { fillColor: lightBg }, theme: 'grid',
      });
      y = (doc as any).lastAutoTable.finalY + 10;
    }

    // ── PAGE 3 : Objectif 2 — Infrastructures ──────────────────────────────
    doc.addPage();
    addHeader(3);
    y = 26;
    y = sectionTitle('Objectif 2 — Infrastructures portuaires', y);

    if (this.escales?.tauxOccupation?.length) {
      autoTable(doc, {
        startY: y,
        head: [['Port', 'Taux d\'occupation (%)', 'Nb postes']],
        body: this.escales.tauxOccupation.map(r => [
          r.portName.replace('PORT DE ', '').replace('PORT DU ', ''),
          r.tauxOccupationPct.toFixed(1) + ' %',
          r.nbPostes,
        ]),
        margin: { left: margin, right: margin },
        styles: { fontSize: 9, cellPadding: 3 },
        headStyles: { fillColor: navy, textColor: 255, fontStyle: 'bold' },
        columnStyles: { 1: { halign: 'center' }, 2: { halign: 'center' } },
        alternateRowStyles: { fillColor: lightBg }, theme: 'grid',
      });
      y = (doc as any).lastAutoTable.finalY + 10;
    }

    if (this.geography?.trafficByPort?.length) {
      y = sectionTitle('ICP 6 — Trafic par port : escales et tonnage', y);
      autoTable(doc, {
        startY: y,
        head: [['Port', 'Nb Escales', 'Tonnage (t)']],
        body: this.geography.trafficByPort.map(r => [
          r.portName.replace('PORT DE ', '').replace('PORT DU ', ''),
          this.pdfNum(r.nbEscales),
          this.pdfTonnage(r.tonnageKg),
        ]),
        margin: { left: margin, right: margin },
        styles: { fontSize: 9, cellPadding: 3 },
        headStyles: { fillColor: blue, textColor: 255 },
        columnStyles: { 1: { halign: 'center' }, 2: { halign: 'right' } },
        alternateRowStyles: { fillColor: lightBg }, theme: 'grid',
      });
      y = (doc as any).lastAutoTable.finalY + 10;
    }

    // ── PAGE 4 : Objectif 3 — Marchandises ─────────────────────────────────
    doc.addPage();
    addHeader(4);
    y = 26;
    y = sectionTitle('Objectif 3 — Trafic des marchandises', y);

    const marcKpiRows = [
      ['ICP 9 — Tonnage total', this.pdfTonnage(this.marchandises?.kpis?.['totalTonnageKg'])],
      ['ICP 10 — Nombre de colis', this.pdfNum(this.marchandises?.kpis?.['totalColis'])],
      ['Lignes de connaissement', this.pdfNum(this.marchandises?.kpis?.['lignesConnaissement'])],
      ['ICP 12 — Duree moy. manutention (j)', Number(this.marchandises?.kpis?.['avgManutentionJours'] ?? 0).toFixed(1)],
    ];
    autoTable(doc, {
      startY: y, head: [['Indicateur', 'Valeur']], body: marcKpiRows,
      margin: { left: margin, right: margin },
      styles: { fontSize: 9, cellPadding: 3 },
      headStyles: { fillColor: navy, textColor: 255, fontStyle: 'bold' },
      alternateRowStyles: { fillColor: lightBg }, theme: 'grid',
    });
    y = (doc as any).lastAutoTable.finalY + 10;

    if (this.marchandises?.topFamilles?.length) {
      y = sectionTitle('ICP 11 — Trafic par famille de marchandise (NSH)', y);
      autoTable(doc, {
        startY: y,
        head: [['Famille NSH', 'Tonnage (kg)', 'Nb opérations']],
        body: this.marchandises.topFamilles.slice(0, 12).map((r: any) => [
          r.famille ?? '',
          this.pdfTonnage(r.tonnageKg ?? 0),
          this.pdfNum(r.lignes ?? 0),
        ]),
        margin: { left: margin, right: margin },
        styles: { fontSize: 8, cellPadding: 2.5 },
        headStyles: { fillColor: blue, textColor: 255 },
        alternateRowStyles: { fillColor: lightBg }, theme: 'grid',
      });
      y = (doc as any).lastAutoTable.finalY + 10;
    }

    // ── PAGE 5 : Objectif 4 — Partenaires ──────────────────────────────────
    doc.addPage();
    addHeader(5);
    y = 26;
    y = sectionTitle('Objectif 4 — Partenaires commerciaux', y);

    if (this.geography?.trafficByPays?.length) {
      autoTable(doc, {
        startY: y,
        head: [['Pays partenaire', 'Tonnage (t)', 'Nb opérations']],
        body: this.geography.trafficByPays.map(r => [
          r.pays,
          this.pdfTonnage(r.tonnageKg),
          this.pdfNum(r.nbOperations),
        ]),
        margin: { left: margin, right: margin },
        styles: { fontSize: 8.5, cellPadding: 3 },
        headStyles: { fillColor: navy, textColor: 255, fontStyle: 'bold' },
        columnStyles: { 1: { halign: 'right' }, 2: { halign: 'center' } },
        alternateRowStyles: { fillColor: lightBg }, theme: 'grid',
      });
      y = (doc as any).lastAutoTable.finalY + 10;
    }

    if (this.escales?.hubRepartition) {
      const hub = this.escales.hubRepartition;
      y = sectionTitle('ICP 14 — Répartition hub : cabotage vs international', y);
      const total = hub.totalEscales || 1;
      autoTable(doc, {
        startY: y,
        head: [['Catégorie', 'Nb Escales', 'Part (%)']],
        body: [
          ['International', this.pdfNum(hub.hubInternational), ((hub.hubInternational / total) * 100).toFixed(1) + ' %'],
          ['Cabotage', this.pdfNum(hub.hubCabotage), ((hub.hubCabotage / total) * 100).toFixed(1) + ' %'],
          ['Total', this.pdfNum(hub.totalEscales), '100 %'],
        ],
        margin: { left: margin, right: margin },
        styles: { fontSize: 9, cellPadding: 3 },
        headStyles: { fillColor: blue, textColor: 255 },
        columnStyles: { 1: { halign: 'center' }, 2: { halign: 'center' } },
        alternateRowStyles: { fillColor: lightBg }, theme: 'grid',
      });
      y = (doc as any).lastAutoTable.finalY + 10;
    }

    // ── PAGE 6 : Prédiction IA ──────────────────────────────────────────────
    doc.addPage();
    addHeader(6);
    y = 26;
    y = sectionTitle('Prédiction IA — Résultats des modèles', y);

    if (this.best) {
      const mlRows = [
        ['Cible cargo', 'Cargo throughput index (prochaine période)'],
        ['Meilleur modèle cargo', this.best.model ?? '—'],
        ['R² cargo (holdout)', Number(this.best.r2 ?? 0).toFixed(3)],
        ['MAE cargo', Number(this.best.mae ?? 0).toFixed(3)],
        ['RMSE cargo', Number(this.best.rmse ?? 0).toFixed(3)],
      ];
      autoTable(doc, {
        startY: y, head: [['Métrique', 'Valeur']], body: mlRows,
        margin: { left: margin, right: col2 - 4 },
        styles: { fontSize: 9, cellPadding: 3 },
        headStyles: { fillColor: navy, textColor: 255 },
        alternateRowStyles: { fillColor: lightBg }, theme: 'grid',
        tableWidth: colW,
      });

      if (this.vesselCallsBest) {
        const callsRows = [
          ['Cible escales', 'Nombre d\'escales (prochaine période)'],
          ['Meilleur modèle', this.vesselCallsBest.model ?? '—'],
          ['R² escales (holdout)', Number(this.vesselCallsBest.r2 ?? 0).toFixed(3)],
          ['RMSE', Number(this.vesselCallsBest.rmse ?? 0).toFixed(3)],
          ['Bat le modèle naif', this.vesselCallsBest.beats_naive ? 'Oui' : 'Non'],
        ];
        autoTable(doc, {
          startY: y, head: [['Métrique', 'Valeur']], body: callsRows,
          margin: { left: col2, right: margin },
          styles: { fontSize: 9, cellPadding: 3 },
          headStyles: { fillColor: blue, textColor: 255 },
          alternateRowStyles: { fillColor: lightBg }, theme: 'grid',
          tableWidth: colW,
        });
      }
      y = (doc as any).lastAutoTable.finalY + 10;
    }

    if (this.congestionPredictions?.length) {
      y = sectionTitle('Prédiction de congestion par port', y);
      autoTable(doc, {
        startY: y,
        head: [['Port', 'Taux congestion prédit (%)', 'Niveau', 'Tendance']],
        body: this.congestionPredictions.map(c => [
          c.portName,
          Number(c.predictedNext ?? 0).toFixed(1) + ' %',
          c.predictedNext >= 70 ? 'Élevé' : c.predictedNext >= 40 ? 'Moyen' : 'Faible',
          c.trend ?? '—',
        ]),
        margin: { left: margin, right: margin },
        styles: { fontSize: 8.5, cellPadding: 3 },
        headStyles: { fillColor: navy, textColor: 255 },
        columnStyles: { 1: { halign: 'center' }, 2: { halign: 'center' }, 3: { halign: 'center' } },
        alternateRowStyles: { fillColor: lightBg }, theme: 'grid',
      });
      y = (doc as any).lastAutoTable.finalY + 10;
    }

    // ── Add header on page 1 last (cover doesn't get standard header) ───────
    // Add page numbers on all pages
    const totalPages = doc.getNumberOfPages();
    for (let i = 2; i <= totalPages; i++) {
      doc.setPage(i);
      addHeader(i);
    }

    const fileName = `rapport_maritime_${new Date().toISOString().slice(0, 10)}.pdf`;
    doc.save(fileName);
  }

  private initializeFilters(): void {
    if (!this.series.length) {
      return;
    }
    const months = this.series.map((row) => row.monthIndex);
    this.minMonth = Math.min(...months);
    this.maxMonth = Math.max(...months);
    this.selectedStartMonth = this.minMonth;
    this.selectedEndMonth = this.maxMonth;
  }

  filteredTypeNavires(): Array<Record<string, string | number>> {
    const rows = this.escales?.byTypeNavire ?? [];
    return rows.filter(
      (row) => this.selectedTypeNavire === 'all' || String(row['typeNavire']) === this.selectedTypeNavire
    );
  }

  filteredFamilles(): Array<Record<string, string | number>> {
    const rows = this.marchandises?.topFamilles ?? [];
    return rows.filter(
      (row) => this.selectedFamille === 'all' || String(row['famille']) === this.selectedFamille
    );
  }

  filteredOperations(): Array<Record<string, string | number>> {
    const rows = this.marchandises?.byOperation ?? [];
    return rows.filter(
      (row) => this.selectedOperation === 'all' || String(row['operation']) === this.selectedOperation
    );
  }

  exportJson(): void {
    const payload = this.reportPayload();
    this.download(
      `ommp-${this.activeSection}-report.json`,
      JSON.stringify(payload, null, 2),
      'application/json'
    );
  }

  exportCsv(): void {
    const rows = this.csvRowsForSection();
    if (!rows.length) {
      return;
    }
    const headers = Object.keys(rows[0]);
    const csv = [
      headers.join(','),
      ...rows.map((row) =>
        headers.map((key) => `"${String(row[key] ?? '').replaceAll('"', '""')}"`).join(',')
      ),
    ].join('\n');
    this.download(`ommp-${this.activeSection}-report.csv`, csv, 'text/csv');
  }

  private reportPayload(): Record<string, unknown> {
    return {
      generatedAt: new Date().toISOString(),
      activeSection: this.activeSection,
      filters: {
        startMonth: this.selectedStartMonth,
        endMonth: this.selectedEndMonth,
        portCode: this.selectedPortCode,
        congestion: this.selectedCongestionLevel,
        typeNavire: this.selectedTypeNavire,
        famille: this.selectedFamille,
        operation: this.selectedOperation,
      },
      overview: this.operations,
      escales: this.escales,
      marchandises: this.marchandises,
      geography: this.geography,
      bestModel: this.best,
    };
  }

  private csvRowsForSection(): Array<Record<string, unknown>> {
    if (this.activeSection === 'navires') {
      return this.filteredTypeNavires();
    }
    if (this.activeSection === 'marchandises') {
      return this.filteredFamilles();
    }
    if (this.activeSection === 'prediction') {
      return this.series as unknown as Array<Record<string, unknown>>;
    }
    return this.filteredPorts() as unknown as Array<Record<string, unknown>>;
  }

  private download(filename: string, content: string, type: string): void {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  }
}
