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
  private mlLoaded = false;

  @ViewChild('canvasCalls') canvasCalls?: ElementRef<HTMLCanvasElement>;
  @ViewChild('canvasCargo') canvasCargo?: ElementRef<HTMLCanvasElement>;
  @ViewChild('canvasAvpCargo') canvasAvpCargo?: ElementRef<HTMLCanvasElement>;
  @ViewChild('canvasAvpCalls') canvasAvpCalls?: ElementRef<HTMLCanvasElement>;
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
  activeSection: 'accueil' | 'escales' | 'marchandises' | 'prediction' | 'rapports' = 'accueil';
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
          if (this.activeSection === 'marchandises') this.renderMarchandisesCharts();
          if (this.activeSection === 'escales') this.renderEscalesCharts();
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
          if (this.activeSection === 'accueil') setTimeout(() => this.initLeafletMap(), 150);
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

  switchSection(section: 'accueil' | 'escales' | 'marchandises' | 'prediction' | 'rapports'): void {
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
    if (section === 'marchandises') {
      setTimeout(() => this.renderMarchandisesCharts(), 80);
    }
    if (section === 'escales') {
      setTimeout(() => this.renderEscalesCharts(), 80);
    }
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
    const cargoAvp = this.avp.find(a => a.label === 'cargo');
    const callsAvp = this.avp.find(a => a.label === 'vessel_calls');
    const n = cargoAvp?.n_test ?? 0;
    const labels = Array.from({ length: n }, (_, i) => `M-${n - i}`);

    const ctx1 = this.canvasAvpCargo?.nativeElement;
    if (ctx1 && cargoAvp) {
      this.chartAvpCargo?.destroy();
      const bestKey = Object.keys(cargoAvp.holdout_predictions).find(k => k !== 'HoltWinters') ?? Object.keys(cargoAvp.holdout_predictions)[0] ?? '';
      const toB = (arr: number[]) => arr.map(v => +(v / 1e9).toFixed(3));
      this.chartAvpCargo = new Chart(ctx1, {
        type: 'line',
        data: {
          labels,
          datasets: [
            { label: 'Réel (Md kg)', data: toB(cargoAvp.holdout_actuals), borderColor: '#047857', backgroundColor: 'rgba(4,120,87,0.1)', tension: 0.3, fill: true, pointRadius: 4 },
            { label: `Prédit — ${bestKey}`, data: toB(cargoAvp.holdout_predictions[bestKey] ?? []), borderColor: '#f97316', borderDash: [5, 5], tension: 0.3, pointRadius: 4 },
          ],
        },
        options: {
          responsive: true,
          plugins: { legend: { display: true }, title: { display: true, text: 'Cargo : Réel vs Prédit (jeu de test)' } },
          scales: { y: { title: { display: true, text: 'Milliards de kg' } } },
        },
      });
    }

    const ctx2 = this.canvasAvpCalls?.nativeElement;
    if (ctx2 && callsAvp) {
      this.chartAvpCalls?.destroy();
      const bestKey = Object.keys(callsAvp.holdout_predictions).find(k => k !== 'holt_winters') ?? '';
      this.chartAvpCalls = new Chart(ctx2, {
        type: 'line',
        data: {
          labels: Array.from({ length: callsAvp.n_test }, (_, i) => `M-${callsAvp.n_test - i}`),
          datasets: [
            { label: 'Reel (escales)', data: callsAvp.holdout_actuals, borderColor: '#1d4ed8', backgroundColor: 'rgba(29,78,216,0.1)', tension: 0.2, fill: true },
            { label: 'Predit (' + bestKey + ')', data: callsAvp.holdout_predictions[bestKey] ?? [], borderColor: '#dc2626', borderDash: [5, 5], tension: 0.2 },
          ],
        },
        options: { responsive: true, plugins: { legend: { display: true }, title: { display: true, text: 'Escales : Reel vs Predit (holdout)' } } },
      });
    }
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

  private renderEscalesCharts(): void {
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
    if (this.activeSection === 'prediction') {
      setTimeout(() => this.renderCharts(), 50);
    } else if (this.activeSection === 'accueil') {
      setTimeout(() => this.initLeafletMap(), 50);
    } else if (this.activeSection === 'marchandises') {
      setTimeout(() => this.renderMarchandisesCharts(), 50);
    } else if (this.activeSection === 'escales') {
      setTimeout(() => this.renderEscalesCharts(), 50);
    }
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

  exportPdf(): void {
    document.title = `Maritime report - months ${this.selectedStartMonth}-${this.selectedEndMonth}`;
    window.print();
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
    if (this.activeSection === 'escales') {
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
