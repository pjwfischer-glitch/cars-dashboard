import { Component, OnInit, ChangeDetectorRef, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpClient } from '@angular/common/http';
import { HighchartsChartModule } from 'highcharts-angular'; 
import * as Highcharts from 'highcharts';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { FormsModule } from '@angular/forms';



// --- INTERFACES ---
interface Bron { id: string; type: 'warm' | 'koud'; status: 'In Bedrijf' | 'Rust' | 'Storing'; druk: number; flow: number; temp: number; kleur: string; }

interface AnalyseData { 
  datum: string; 
  onttrokken_m3: number;
  retour_koel_m3: number;
  retour_warm_m3: number;
  retour_totaal_m3: number;
  max_debiet_m3h: number;
  gespuid_m3: number;
  max_temp_retour: number;
  gem_temp_ont_koel: number;
  gem_temp_ret_koel: number;
  gem_temp_ont_warm: number;
  gem_temp_ret_warm: number;
  energie_koude_mwh: number;
  energie_warmte_mwh: number;
  energie_verbruik_mwh: number;
  productiviteit: number;
}

// MODULE INTERFACES
interface ReportSchedule { mRID: string; starttime: string; installation: string; profile: string; status: boolean; length: string; emailTemplate: string; contactPerson: string; scheme: string; addReport: boolean; }

// Data Kwaliteit - Datapunt met flags voor de tabel weergave
interface DataTableRow {
  timestamp: string;
  value: number | null;
  unit: string;
  flag: 'OK' | 'Missing' | 'Validity' | 'Accuracy';
  zScore: number | null;
  description: string;
  selected?: boolean;
}

// Validatie Regel - uitgebreid model
interface ValidationRuleExtended {
  mRID: string;
  name: string;
  unit: string;
  // Completeness
  expectedInterval: number;        // Verwacht meetinterval in minuten (bv. 15 = elke 15 min)
  maxMissingSignals: number;        // Max aaneengesloten ontbrekende intervals → Missing flag
  // Validity (Range)
  minValue: number;
  maxValue: number;
  // Accuracy (Moving Mean Control Limits)
  movingMeanWindow: number;   // default 5
  controlLimitFactor: number; // std dev multiplier, default 3
  // Cross-variable check
  crossCheckEnabled: boolean;
  crossCheckVariable: string;
  crossCheckOperator: 'must_be_less_than' | 'must_be_greater_than' | 'must_equal';
}

interface VisualizationBinding { 
    mRID: string; 
    position: string; 
    trigger: string; 
    refreshRate: number; 
    visualizations: string[];           // Verplicht: minimaal één
    scopeMode: 'profiles' | 'clusters'; // Verplicht: kies één van de twee modi
    profiles: string[];                 // Actief als scopeMode === 'profiles'
    clusters: string[];                 // Actief als scopeMode === 'clusters'
}
interface DataValidationVariable { mRID: string; unitId: string; name: string; cumulative: boolean; minimum: number; maximum: number; maxInactiveSignals: number; movingRange: number; mean: number; standardDeviation: number; }
interface DataQualityReport { mRID: string; analysisDate: string; qualityScore: number; completeness: number; validity: number; accuracyScore: number; }
interface DataIssue { id: string; timestamp: string; variable: string; value: any; type: 'Completeness' | 'Validity' | 'Accuracy'; description: string; }
interface ModificationHistory { mRID: string; timestamp: string; modifiedBy: string; actionType: string; originalValue: any; newValue: any; reason: string; variable: string; }
interface ClusterNode { id: string; name: string; type: 'Campus' | 'Gebouw' | 'Asset'; parentId: string | null; expanded?: boolean; children?: ClusterNode[]; scopeId: string; }

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, HighchartsChartModule, FormsModule],
  templateUrl: './app.html',
  styleUrl: './app.css'
})


export class App implements OnInit {
  public cd = inject(ChangeDetectorRef);
  Highcharts: typeof Highcharts = Highcharts;
  chartInstance: Highcharts.Chart | undefined;
private http = inject(HttpClient);
scatterChartOptions: any;
  // NAVIGATIE
  currentView: 'ems' | 'ates' = 'ems'; 
  activeAtesPage: string = 'proces'; 
  showReportingMenu: boolean = false;
  showSettingsMenu: boolean = false;

  showExportMenu: boolean = false;
  showExportModal: boolean = false;
  validationTab: string = 'completeness';

  // MODALS
  isAddingSchedule: boolean = false; isAddingBinding: boolean = false; isAddingCluster: boolean = false; 
  isViewingIssues: boolean = false; isCorrectingIssue: boolean = false;

  // DATA QUALITY STATE
  showDataQuality: boolean = false;
  
  selectedDQVariable: string = 'Supply Temperature';
  dqVariables: string[] = ['Supply Temperature', 'Return Temperature', 'Flow', 'Power', 'Total Energy', 'Pressure'];

  // NIEUW: Frequentie en Tijdsduur
  selectedFrequency: string = '15 minuten';
  dqFrequencies: string[] = ['1 minuut', '5 minuten', '15 minuten', '1 uur', '1 dag'];

  selectedTimeRange: string = 'Afgelopen maand';
  dqTimeRanges: string[] = ['Afgelopen 24 uur', 'Afgelopen 7 dagen', 'Afgelopen maand', 'Afgelopen jaar'];

  calculateDQ() {
      this.rapportStatus = 'loading'; 
      this.cd.detectChanges();
      setTimeout(() => {
          this.showDataQuality = true;
          this.rapportStatus = 'idle'; 
          this.cd.detectChanges();
      }, 600);
  }

  // STATE
  selectedScope: string = 'campus'; 
  selectedNodeName: string = 'Campus Drachten';
  selectedNodeType: string = 'Campus';

  // --- ANALYSE & RAPPORTAGE STATE ---
  analysisMode: 'Analyse' | 'Reporting' = 'Analyse'; // Voor de aparte Analyse pagina
  procesViewMode: 'Analyse' | 'ClusterReporting' = 'Analyse'; // NIEUW: Voor de Proces pagina
  selectedGraphType: string = 'TimeSeries';
  selectedProfile: string = 'Standaard Analyse'; 

  // EMS DATA
  atesTotalFlow: number = 0; solarPower: number = 45.2; evTotalLoad: number = 42; indoorTemp: number = 21.5;
  rapportStatus: 'idle' | 'loading' | 'success' = 'idle';
  dqGaps: number = 4; dqSpikes: number = 12; isCorrecting: boolean = false;

  // BASE DATA
  baseData: AnalyseData[] = [
  {
    "datum": "Jan",
    "onttrokken_m3": 79649.3,
    "retour_koel_m3": 61.1,
    "retour_warm_m3": 79588.2,
    "retour_totaal_m3": 79649.3,
    "max_debiet_m3h": 230.0,
    "gespuid_m3": 0.0,
    "max_temp_retour": 16.6,
    "gem_temp_ont_koel": 9.0,
    "gem_temp_ret_koel": 15.9,
    "gem_temp_ont_warm": 16.8,
    "gem_temp_ret_warm": 7.1,
    "energie_koude_mwh": 914.4,
    "energie_warmte_mwh": 1.5,
    "energie_verbruik_mwh": 338.71,
    "productiviteit": 11.5
  },
  {
    "datum": "Feb",
    "onttrokken_m3": 47663.8,
    "retour_koel_m3": 676.5,
    "retour_warm_m3": 46987.3,
    "retour_totaal_m3": 47663.8,
    "max_debiet_m3h": 246.9,
    "gespuid_m3": 0.0,
    "max_temp_retour": 17.3,
    "gem_temp_ont_koel": 9.3,
    "gem_temp_ret_koel": 15.3,
    "gem_temp_ont_warm": 16.1,
    "gem_temp_ret_warm": 7.3,
    "energie_koude_mwh": 492.1,
    "energie_warmte_mwh": 16.6,
    "energie_verbruik_mwh": 249.25,
    "productiviteit": 10.67
  },
  {
    "datum": "Mrt",
    "onttrokken_m3": 45868.1,
    "retour_koel_m3": 4551.1,
    "retour_warm_m3": 40504.0,
    "retour_totaal_m3": 45055.1,
    "max_debiet_m3h": 277.2,
    "gespuid_m3": 813.0,
    "max_temp_retour": 18.0,
    "gem_temp_ont_koel": 8.4,
    "gem_temp_ret_koel": 15.1,
    "gem_temp_ont_warm": 15.7,
    "gem_temp_ret_warm": 7.5,
    "energie_koude_mwh": 404.54,
    "energie_warmte_mwh": 46.8,
    "energie_verbruik_mwh": 228.72,
    "productiviteit": 10.02
  },
  {
    "datum": "Apr",
    "onttrokken_m3": 42974.7,
    "retour_koel_m3": 17083.8,
    "retour_warm_m3": 25890.9,
    "retour_totaal_m3": 42974.7,
    "max_debiet_m3h": 191.5,
    "gespuid_m3": 0.0,
    "max_temp_retour": 22.4,
    "gem_temp_ont_koel": 8.1,
    "gem_temp_ret_koel": 15.5,
    "gem_temp_ont_warm": 15.4,
    "gem_temp_ret_warm": 7.6,
    "energie_koude_mwh": 132.62,
    "energie_warmte_mwh": 130.2,
    "energie_verbruik_mwh": 174.16,
    "productiviteit": 6.12
  },
  {
    "datum": "Mei",
    "onttrokken_m3": 58191.2,
    "retour_koel_m3": 57137.0,
    "retour_warm_m3": 1054.2,
    "retour_totaal_m3": 58191.2,
    "max_debiet_m3h": 281.8,
    "gespuid_m3": 0.0,
    "max_temp_retour": 22.6,
    "gem_temp_ont_koel": 8.0,
    "gem_temp_ret_koel": 15.6,
    "gem_temp_ont_warm": 15.7,
    "gem_temp_ret_warm": 9.0,
    "energie_koude_mwh": 3.6,
    "energie_warmte_mwh": 447.54,
    "energie_verbruik_mwh": 83.69,
    "productiviteit": 7.75
  },
  {
    "datum": "Jun",
    "onttrokken_m3": 77528.9,
    "retour_koel_m3": 75730.1,
    "retour_warm_m3": 1798.8,
    "retour_totaal_m3": 77528.9,
    "max_debiet_m3h": 388.7,
    "gespuid_m3": 0.0,
    "max_temp_retour": 21.0,
    "gem_temp_ont_koel": 8.7,
    "gem_temp_ret_koel": 16.2,
    "gem_temp_ont_warm": 16.1,
    "gem_temp_ret_warm": 8.8,
    "energie_koude_mwh": 13.5,
    "energie_warmte_mwh": 667.9,
    "energie_verbruik_mwh": 103.36,
    "productiviteit": 8.79
  },
  {
    "datum": "Jul",
    "onttrokken_m3": 119166.7,
    "retour_koel_m3": 119016.1,
    "retour_warm_m3": 150.6,
    "retour_totaal_m3": 119166.7,
    "max_debiet_m3h": 393.6,
    "gespuid_m3": 0.0,
    "max_temp_retour": 21.7,
    "gem_temp_ont_koel": 9.3,
    "gem_temp_ret_koel": 16.9,
    "gem_temp_ont_warm": 16.8,
    "gem_temp_ret_warm": 9.9,
    "energie_koude_mwh": 0.6,
    "energie_warmte_mwh": 1090.6,
    "energie_verbruik_mwh": 135.31,
    "productiviteit": 9.16
  },
  {
    "datum": "Aug",
    "onttrokken_m3": 153741.5,
    "retour_koel_m3": 153708.5,
    "retour_warm_m3": 33.0,
    "retour_totaal_m3": 153741.5,
    "max_debiet_m3h": 407.9,
    "gespuid_m3": 0.0,
    "max_temp_retour": 23.9,
    "gem_temp_ont_koel": 10.1,
    "gem_temp_ret_koel": 18.0,
    "gem_temp_ont_warm": 0.0,
    "gem_temp_ret_warm": 0.0,
    "energie_koude_mwh": 0.8,
    "energie_warmte_mwh": 1446.2,
    "energie_verbruik_mwh": 197.75,
    "productiviteit": 9.41
  },
  {
    "datum": "Sep",
    "onttrokken_m3": 58125.4,
    "retour_koel_m3": 54562.9,
    "retour_warm_m3": 3562.5,
    "retour_totaal_m3": 58125.4,
    "max_debiet_m3h": 410.8,
    "gespuid_m3": 0.0,
    "max_temp_retour": 24.0,
    "gem_temp_ont_koel": 10.6,
    "gem_temp_ret_koel": 17.8,
    "gem_temp_ont_warm": 17.3,
    "gem_temp_ret_warm": 8.7,
    "energie_koude_mwh": 35.6,
    "energie_warmte_mwh": 1446.1,
    "energie_verbruik_mwh": 175.76,
    "productiviteit": 25.49
  },
  {
    "datum": "Okt",
    "onttrokken_m3": 10669.3,
    "retour_koel_m3": 0.0,
    "retour_warm_m3": 9743.3,
    "retour_totaal_m3": 9743.3,
    "max_debiet_m3h": 412.5,
    "gespuid_m3": 926.0,
    "max_temp_retour": 22.1,
    "gem_temp_ont_koel": 10.3,
    "gem_temp_ret_koel": 16.2,
    "gem_temp_ont_warm": 17.1,
    "gem_temp_ret_warm": 8.3,
    "energie_koude_mwh": 97.8,
    "energie_warmte_mwh": 62.0,
    "energie_verbruik_mwh": 137.32,
    "productiviteit": 16.4
  },
  {
    "datum": "Nov",
    "onttrokken_m3": 42473.7,
    "retour_koel_m3": 0.0,
    "retour_warm_m3": 42473.7,
    "retour_totaal_m3": 42473.7,
    "max_debiet_m3h": 160.0,
    "gespuid_m3": 0.0,
    "max_temp_retour": 18.0,
    "gem_temp_ont_koel": 9.0,
    "gem_temp_ret_koel": 16.1,
    "gem_temp_ont_warm": 18.3,
    "gem_temp_ret_warm": 7.5,
    "energie_koude_mwh": 590.95,
    "energie_warmte_mwh": 0.0,
    "energie_verbruik_mwh": 277.77,
    "productiviteit": 13.91
  },
  {
    "datum": "Dec",
    "onttrokken_m3": 74070.5,
    "retour_koel_m3": 66.7,
    "retour_warm_m3": 74003.8,
    "retour_totaal_m3": 74070.5,
    "max_debiet_m3h": 192.8,
    "gespuid_m3": 0.0,
    "max_temp_retour": 18.1,
    "gem_temp_ont_koel": 9.0,
    "gem_temp_ret_koel": 16.4,
    "gem_temp_ont_warm": 17.7,
    "gem_temp_ret_warm": 7.2,
    "energie_koude_mwh": 824.4,
    "energie_warmte_mwh": 4.7,
    "energie_verbruik_mwh": 352.99,
    "productiviteit": 11.19
  }
];

  genData(factor: number): AnalyseData[] {
    return this.baseData.map(d => ({
      ...d,
      onttrokken_m3: Math.round(d.onttrokken_m3 * factor),
      retour_koel_m3: Math.round(d.retour_koel_m3 * factor),
      retour_warm_m3: Math.round(d.retour_warm_m3 * factor),
      retour_totaal_m3: Math.round(d.retour_totaal_m3 * factor),
      energie_koude_mwh: parseFloat((d.energie_koude_mwh * factor).toFixed(1)),
      energie_warmte_mwh: parseFloat((d.energie_warmte_mwh * factor).toFixed(1)),
      energie_verbruik_mwh: parseFloat((d.energie_verbruik_mwh * factor).toFixed(1))
    }));
  }

  // DATA PER GEBOUW
  jaarRapportGebouw1 = this.genData(0.15); 
  jaarRapportGebouw2 = this.genData(0.25); 
  jaarRapportGebouw3 = this.genData(0.20); 
  jaarRapportGebouw4 = this.genData(0.30); 
  jaarRapportGebouw5 = this.genData(0.10);

  // DATA KWALITEIT
  qualityReport: DataQualityReport = { mRID: 'QR-2025-01', analysisDate: new Date().toISOString(), qualityScore: 8.4, completeness: 98, validity: 92, accuracyScore: 95 };
  
  detectedIssues: DataIssue[] = [
    { id: 'ERR-01', timestamp: '2025-01-13 14:10', variable: 'Temp_Aanvoer_W01', value: 145,  type: 'Validity',      description: 'Waarde > Maximum (25°C)',          },
    { id: 'ERR-02', timestamp: '2025-01-13 14:15', variable: 'Flow_K02',          value: null,  type: 'Completeness',  description: 'Ontbrekende meting (signal loss)' },
    { id: 'ERR-03', timestamp: '2025-01-12 09:00', variable: 'Druk_W01',          value: 2.1,   type: 'Accuracy',      description: 'Spike gedetecteerd (Z > 3σ)'      },
    { id: 'ERR-04', timestamp: '2025-01-13 10:30', variable: 'Flow_Hoofd',         value: 78,    type: 'Accuracy',      description: 'Accumulated value after 7× Missing (Z = 33σ)'           },
    { id: 'ERR-05', timestamp: '2025-01-10 16:45', variable: 'Flow_Hoofd',        value: 187,   type: 'Validity',      description: 'Waarde > Maximum (150 m³/h)'      },
    { id: 'ERR-06', timestamp: '2025-01-10 08:30', variable: 'Druk_K02',          value: -0.5,  type: 'Validity',      description: 'Waarde < Minimum (0 bar)'         },
    { id: 'ERR-07', timestamp: '2025-01-09 21:00', variable: 'Temp_Aanvoer_W01',  value: 3.5,   type: 'Accuracy',      description: 'Afwijking t.o.v. moving mean (Z = 4.2σ)' },
  ];

  // Uitgebreide validatie regels
  validationRulesExtended: ValidationRuleExtended[] = [
    { mRID: 'VAL-01', name: 'Heat extracted (daily total)', unit: 'm³',  expectedInterval: 1, maxMissingSignals: 2, minValue: 0,   maxValue: 100, movingMeanWindow: 10, controlLimitFactor: 5, crossCheckEnabled: false, crossCheckVariable: '', crossCheckOperator: 'must_be_less_than' },
    { mRID: 'VAL-02', name: 'Cold extracted (daily total)', unit: 'm³',  expectedInterval: 1, maxMissingSignals: 2, minValue: 0,   maxValue: 100, movingMeanWindow: 10, controlLimitFactor: 5, crossCheckEnabled: false, crossCheckVariable: '', crossCheckOperator: 'must_be_less_than' },
  ];
  
  // Legacy (behouden voor backwards compat)
  validationRules: DataValidationVariable[] = [
    { mRID: 'VAL-01', unitId: '°C',   name: 'Temperatuur Bronnen',  cumulative: false, minimum: 4, maximum: 25,  maxInactiveSignals: 5,  movingRange: 2, mean: 12, standardDeviation: 1.5 },
    { mRID: 'VAL-02', unitId: 'm³/h', name: 'Flow Hoofdleiding',    cumulative: true,  minimum: 0, maximum: 150, maxInactiveSignals: 10, movingRange: 10, mean: 45, standardDeviation: 5 },
  ];
  
  modHistory: ModificationHistory[] = [
    { mRID: 'MOD-001', timestamp: '2025-01-10 10:00', modifiedBy: 'Jesper1107', actionType: 'Interpolate', variable: 'Temp_K01', originalValue: 0, newValue: 8.5, reason: 'Sensor uitval' }
  ];

  selectedIssue: DataIssue | null = null;
  correctionMethod: string = 'Interpolate';
  manualCorrectionValue: number = 0;
  correctionMethods = ['ManualOverwrite', 'LastGoodValue', 'Interpolate', 'ReplaceWithZero', 'Discard'];

  // Dummy Z-score per issue id (berekend op basis van mean/std van het signaal)
  issueZScores: {[key: string]: number} = {
    'ERR-01': 8.7,   // extreme outlier
    'ERR-02': 0,     // missing, geen z-score
    'ERR-03': 3.8,
    'ERR-04': 33.0, // Accumulated value after 7× Missing
    'ERR-05': 5.2,
    'ERR-06': 4.1,
    'ERR-07': 4.2,
  };

  getZScore(issueId: string): number | null {
    const z = this.issueZScores[issueId];
    return (z && z > 0) ? z : null;
  }

  getZScoreColor(z: number | null): string {
    if (z === null) return '#94a3b8';
    if (z >= 5)    return '#dc2626'; // Rood - extreem
    if (z >= 3)    return '#ea580c'; // Oranje - significant
    return '#ca8a04';                 // Geel - mild
  }

  // DATA TABEL (grafiektype = Tabel) - dummy dagwaarden voor geselecteerde variabele
  // ── Echte DQ-tabel state ────────────────────────────────────────────────────
  realDqRows: DataTableRow[] = [];
  dqTableLoading: boolean    = false;
  dqTableLoaded:  boolean    = false;
  dqTableError:   string     = '';
  dqColHeat:      boolean    = true;   // true = warmte, false = koude
  dqMode:         'heat' | 'cold' | 'demo' | 'energie' = 'heat';

  get dataTableRows(): DataTableRow[] { return this.realDqRows; }

  // ── Demo data: Missing-periode gevolgd door geaccumuleerde waarde ─────────
  loadDemoData() {
    this.dqTableLoading = true;
    this.dqTableLoaded  = false;
    this.dqTableError   = '';
    this.realDqRows     = [];
    this.cd.detectChanges();

    // 30 dagwaardes: normaal ~20 m3/dag
    // Dag 8+9: Missing (niet ontvangen)
    // Dag 10: geaccumuleerd over 3 dagen (~60 m3) → Accuracy flag
    const baseMean = 20;
    const baseStd  = 2.5;
    const seed = (i: number) => {
      const x = Math.sin(i * 127.1 + 311.7) * 43758.5453;
      return x - Math.floor(x);
    };

    const rawValues: (number | null)[] = [];
    for (let i = 0; i < 30; i++) {
      if (i === 7 || i === 8) {
        rawValues.push(null);
      } else if (i === 9) {
        const v8  = baseMean + (seed(7)  * 2 - 1) * baseStd;
        const v9  = baseMean + (seed(8)  * 2 - 1) * baseStd;
        const v10 = baseMean + (seed(9)  * 2 - 1) * baseStd;
        rawValues.push(parseFloat((v8 + v9 + v10).toFixed(2)));
      } else {
        rawValues.push(parseFloat((baseMean + (seed(i) * 2 - 1) * baseStd).toFixed(2)));
      }
    }

    const startDate = new Date('2024-11-01');
    const rows: DataTableRow[] = [];
    let consecutiveMissing = 0;

    for (let i = 0; i < rawValues.length; i++) {
      const date = new Date(startDate);
      date.setDate(startDate.getDate() + i);
      const dateStr = date.toISOString().substring(0, 10);
      const val     = rawValues[i];
      const isNull  = val === null;

      let flag:   DataTableRow['flag'] = 'OK';
      let zScore: number | null        = null;
      let desc    = '';

      if (isNull) {
        consecutiveMissing++;
        flag = 'Missing';
        desc = `Expected on ${dateStr} — niet ontvangen (${consecutiveMissing}× in a row)`;
      } else {
        const prev = consecutiveMissing;
        consecutiveMissing = 0;
        const windowVals = (rawValues.slice(Math.max(0, i - this.DQ_WINDOW), i)
          .filter(v => v !== null)) as number[];

        if (windowVals.length >= 3) {
          const wMean = windowVals.reduce((a, b) => a + b, 0) / windowVals.length;
          const wStd  = Math.sqrt(
            windowVals.reduce((s, v) => s + Math.pow(v - wMean, 2), 0) / windowVals.length
          );
          zScore = wStd > 0 ? parseFloat(Math.abs((val - wMean) / wStd).toFixed(2)) : 0;
        }

        if (val < this.DQ_MIN || val > this.DQ_MAX) {
          flag = 'Validity';
          desc = `Waarde ${val} m3 buiten bereik [0-100]`;
        } else if (zScore !== null && zScore > this.DQ_SIGMA) {
          flag = 'Accuracy';
          desc = `Accumulated value after ${prev}x Missing — Z-score ${zScore.toFixed(1)}σ exceeds threshold of ${this.DQ_SIGMA}s`;
        }
      }

      rows.push({ timestamp: dateStr, value: val, unit: 'm3', flag, zScore, description: desc, selected: false });
    }

    this.realDqRows     = rows.reverse();
    this.dqTableLoaded  = true;
    this.dqTableLoading = false;
    this.cd.detectChanges();
  }

  // Validatieparameters (jouw instellingen)
  // Validatieparameters per modus
  private readonly DQ_CFG: { [key: string]: { min: number; max: number; sigma: number; window: number; maxMissing: number; missingFill: number | null; interval: string } } = {
    heat:    { min:   0, max: 100, sigma: 5, window: 10, maxMissing:  2, missingFill: null, interval: '1 dag'     },
    cold:    { min:   0, max: 100, sigma: 5, window: 10, maxMissing:  2, missingFill: null, interval: '1 dag'     },
    energie: { min: -10, max:  10, sigma: 5, window: 20, maxMissing: 25, missingFill:    0, interval: '15 minuten' },
    demo:    { min:   0, max: 100, sigma: 5, window: 10, maxMissing:  2, missingFill: null, interval: '1 dag'     },
  };

  // Shortcuts voor backwards compatibility
  private get DQ_MIN()         { return this.DQ_CFG[this.dqMode]?.min         ?? 0;    }
  private get DQ_MAX()         { return this.DQ_CFG[this.dqMode]?.max         ?? 100;  }
  private get DQ_SIGMA()       { return this.DQ_CFG[this.dqMode]?.sigma       ?? 5;    }
  private get DQ_WINDOW()      { return this.DQ_CFG[this.dqMode]?.window      ?? 10;   }
  private get DQ_MAX_MISSING() { return this.DQ_CFG[this.dqMode]?.maxMissing  ?? 2;    }

  loadRawDqData() {
    this.dqTableLoading = true;
    this.dqTableLoaded  = false;
    this.dqTableError   = '';
    this.realDqRows     = [];
    this.cd.detectChanges();

    this.http.get('ATES_Dagtotalen_RAW_Ongecorrigeerd.csv', { responseType: 'text' })
      .subscribe({
        next: (csv: string) => {
          const lines = csv.split(/\r?\n/).filter(l => l.trim().length > 0);

          // ── 1. Parse CSV ────────────────────────────────────────────────────
          // Kolommen: datum, koude_m3, warmte_m3
          const parsed: { date: string; cold: number | null; heat: number | null }[] = [];
          for (let i = 1; i < lines.length; i++) {
            const cols = lines[i].split(',');
            if (cols.length < 3) continue;
            const date = cols[0].trim().substring(0, 10);
            const cold = cols[1].trim() === '' ? null : parseFloat(cols[1]);
            const heat = cols[2].trim() === '' ? null : parseFloat(cols[2]);
            if (date) parsed.push({ date, cold, heat });
          }

          if (parsed.length === 0) {
            this.dqTableError = 'No valid data rows found.';
            this.dqTableLoading = false;
            this.cd.detectChanges();
            return;
          }

          // ── 2. Kies kolom ───────────────────────────────────────────────────
          const values: (number | null)[] = parsed.map(p =>
            this.dqColHeat ? p.heat : p.cold
          );
          const colLabel = this.dqColHeat ? 'Warmte onttrokken' : 'Koude onttrokken';

          // ── 3. Globale stats (alleen op geldige waarden) ───────────────────
          const valid = values.filter(v => v !== null && !isNaN(v as number)) as number[];
          const gMean = valid.reduce((a, b) => a + b, 0) / valid.length;
          const gStd  = Math.sqrt(
            valid.reduce((s, v) => s + Math.pow(v - gMean, 2), 0) / valid.length
          );

          // ── 4. Valideer elke dag ────────────────────────────────────────────
          const rows: DataTableRow[] = [];
          let   consecutiveMissing   = 0;

          for (let i = 0; i < parsed.length; i++) {
            const date = parsed[i].date;
            const val  = values[i];
            const isNull = val === null || isNaN(val as number);

            let flag:   DataTableRow['flag'] = 'OK';
            let zScore: number | null        = null;
            let desc    = '';

            if (isNull) {
              consecutiveMissing++;
              flag = 'Missing';
              desc = consecutiveMissing > this.DQ_MAX_MISSING
                ? `Missing daily value (${consecutiveMissing}× in a row — above threshold of ${this.DQ_MAX_MISSING})`
                : 'Missing daily value';
            } else {
              consecutiveMissing = 0;
              const v = val as number;

              // Moving mean Z-score
              const windowVals = (values.slice(Math.max(0, i - this.DQ_WINDOW), i)
                .filter(x => x !== null && !isNaN(x as number))) as number[];

              if (windowVals.length >= 3) {
                const wMean = windowVals.reduce((a, b) => a + b, 0) / windowVals.length;
                const wStd  = Math.sqrt(
                  windowVals.reduce((s, x) => s + Math.pow(x - wMean, 2), 0) / windowVals.length
                );
                zScore = wStd > 0 ? parseFloat(Math.abs((v - wMean) / wStd).toFixed(2)) : 0;
              } else {
                zScore = gStd > 0 ? parseFloat(Math.abs((v - gMean) / gStd).toFixed(2)) : 0;
              }

              // Validity (range)
              if (v < this.DQ_MIN || v > this.DQ_MAX) {
                flag = 'Validity';
                desc = v < this.DQ_MIN
                  ? `Waarde ${v.toFixed(1)} m³ < minimum (${this.DQ_MIN})`
                  : `Waarde ${v.toFixed(1)} m³ > maximum (${this.DQ_MAX})`;
              }
              // Accuracy (Z-score)
              else if (zScore !== null && zScore > this.DQ_SIGMA) {
                flag = 'Accuracy';
                desc = `Z-score ${zScore.toFixed(1)}σ exceeds threshold of ${this.DQ_SIGMA}σ`;
              }
            }

            rows.push({
              timestamp: date,
              value:     isNull ? null : parseFloat((val as number).toFixed(2)),
              unit:      'm³',
              flag,
              zScore,
              description: desc,
              selected:  false
            });
          }

          // Nieuwste bovenaan
          this.realDqRows     = rows.reverse();
          this.dqTableLoaded  = true;
          this.dqTableLoading = false;
          this.cd.detectChanges();
        },
        error: () => {
          this.dqTableError   = 'Cannot load ATES_Dagtotalen_RAW_Ongecorrigeerd.csv — is the file in the public folder?';
          this.dqTableLoading = false;
          this.cd.detectChanges();
        }
      });
  }

  loadEnergieData() {
    this.dqTableLoading = true;
    this.dqTableLoaded  = false;
    this.dqTableError   = '';
    this.realDqRows     = [];
    this.cd.detectChanges();

    const cfg = this.DQ_CFG['energie'];

    this.http.get('Energie uit bronnen.csv', { responseType: 'text' })
      .subscribe({
        next: (csv: string) => {
          const lines = csv.split(/\r?\n/).filter(l => l.trim().length > 0);

          // Formaat: M/D/YY HH:MM, koude_kWh, warmte_kWh
          // Voorbeeld: 1/2/24 14:30,0,0.009  →  2 januari 2024 14:30
          const parseMDY = (raw: string): string => {
            const [datePart, timePart = '00:00'] = raw.trim().split(' ');
            const [m, d, y] = datePart.split('/');
            const year = parseInt(y) < 100 ? 2000 + parseInt(y) : parseInt(y);
            const mm   = String(m).padStart(2, '0');
            const dd   = String(d).padStart(2, '0');
            return `${year}-${mm}-${dd} ${timePart}`;
          };

          const parsed: { ts: string; cold: number | null; heat: number | null }[] = [];
          for (let i = 1; i < lines.length; i++) {
            const cols = lines[i].split(',');
            if (cols.length < 3) continue;
            const rawTs = cols[0].trim();
            if (!rawTs) continue;
            const ts2  = parseMDY(rawTs);
            const cold = cols[1].trim() === '' ? null : parseFloat(cols[1]);
            const heat = cols[2].trim() === '' ? null : parseFloat(cols[2]);
            parsed.push({ ts: ts2, cold, heat });
          }

          if (parsed.length === 0) {
            this.dqTableError = 'Geen geldige rijen gevonden in Energie uit bronnen.csv';
            this.dqTableLoading = false;
            this.cd.detectChanges();
            return;
          }

          // Gebruik warmte-koude balans per kwartier als te valideren waarde
          // Ontbrekende kwartieren worden op 0 gezet (missingFill = 0)
          const values: (number | null)[] = parsed.map(p => {
            if (p.heat === null || p.cold === null || isNaN(p.heat as number) || isNaN(p.cold as number)) {
              return cfg.missingFill;  // 0 voor ontbrekend kwartier
            }
            return parseFloat(((p.heat as number) - (p.cold as number)).toFixed(3));
          });

          // Globale stats
          const valid  = values.filter(v => v !== null && !isNaN(v as number)) as number[];
          const gMean  = valid.reduce((a, b) => a + b, 0) / valid.length;
          const gStd   = Math.sqrt(valid.reduce((s, v) => s + Math.pow(v - gMean, 2), 0) / valid.length);

          const rows: DataTableRow[] = [];
          let consecutiveMissing = 0;

          for (let i = 0; i < parsed.length; i++) {
            const tsStr  = parsed[i].ts;
            const val    = values[i];
            const rawNull = parsed[i].heat === null || parsed[i].cold === null ||
                            isNaN(parsed[i].heat as number) || isNaN(parsed[i].cold as number);

            let flag:   DataTableRow['flag'] = 'OK';
            let zScore: number | null        = null;
            let desc    = '';

            if (rawNull) {
              consecutiveMissing++;
              flag = 'Missing';
              desc = consecutiveMissing >= cfg.maxMissing
                ? `Missing quarter-hour (${consecutiveMissing}× in a row — threshold ${cfg.maxMissing})`
                : `Missing quarter-hour`;
            } else {
              consecutiveMissing = 0;
              const v = val as number;

              const windowVals = (values.slice(Math.max(0, i - cfg.window), i)
                .filter(x => x !== null && !isNaN(x as number))) as number[];

              if (windowVals.length >= 3) {
                const wMean = windowVals.reduce((a, b) => a + b, 0) / windowVals.length;
                const wStd  = Math.sqrt(windowVals.reduce((s, x) => s + Math.pow(x - wMean, 2), 0) / windowVals.length);
                zScore = wStd > 0 ? parseFloat(Math.abs((v - wMean) / wStd).toFixed(2)) : 0;
              } else {
                zScore = gStd > 0 ? parseFloat(Math.abs((v - gMean) / gStd).toFixed(2)) : 0;
              }

              if (v < cfg.min || v > cfg.max) {
                flag = 'Validity';
                desc = v < cfg.min
                  ? `Balance ${v.toFixed(2)} kWh < minimum (${cfg.min})`
                  : `Balance ${v.toFixed(2)} kWh > maximum (${cfg.max})`;
              } else if (zScore !== null && zScore > cfg.sigma) {
                flag = 'Accuracy';
                desc = `Z-score ${zScore.toFixed(1)}\u03c3 exceeds threshold of ${cfg.sigma}\u03c3`;
              }
            }

            rows.push({
              timestamp: tsStr,
              value:     rawNull ? null : parseFloat((val as number).toFixed(3)),
              unit:      'kWh',
              flag, zScore, description: desc, selected: false
            });
          }

          this.realDqRows     = rows.reverse();
          this.dqTableLoaded  = true;
          this.dqTableLoading = false;
          this.cd.detectChanges();
        },
        error: () => {
          this.dqTableError   = 'Cannot load Energie uit bronnen.csv — is the file in the public folder?';
          this.dqTableLoading = false;
          this.cd.detectChanges();
        }
      });
  }

    // KPI-samenvatting na analyse
  get dqSummary() {
    const total    = this.realDqRows.length;
    if (total === 0) return null;
    const missing  = this.realDqRows.filter(r => r.flag === 'Missing').length;
    const validity = this.realDqRows.filter(r => r.flag === 'Validity').length;
    const accuracy = this.realDqRows.filter(r => r.flag === 'Accuracy').length;
    const present  = total - missing;
    return {
      total, missing, validity, accuracy,
      completeness: parseFloat((present / total * 100).toFixed(1)),
      validityPct:  parseFloat(((present - validity) / present * 100).toFixed(1)),
      accuracyPct:  parseFloat(((present - accuracy) / present * 100).toFixed(1)),
    };
  }

  selectedTableRows: DataTableRow[] = [];

  get flaggedTableRows(): DataTableRow[] {
    return this.selectedTableRows.filter(r => r.flag !== 'OK');
  }

  get flaggedRowCount(): number {
    return this.dataTableRows.filter(r => r.flag !== 'OK').length;
  }

  get crossCheckRulesCount(): number {
    return this.validationRulesExtended.filter(r => r.crossCheckEnabled).length;
  }

  tableRowSelected(row: DataTableRow, checked: boolean) {
    if (checked) {
      if (!this.selectedTableRows.includes(row)) this.selectedTableRows.push(row);
    } else {
      this.selectedTableRows = this.selectedTableRows.filter(r => r !== row);
    }
  }

  isCorrectedRow: Set<string> = new Set();
  
  applyTableCorrection(row: DataTableRow) {
    if (!this.selectedIssue) return;
    let newValue: any = this.manualCorrectionValue;
    if (this.correctionMethod === 'ReplaceWithZero')  newValue = 0;
    if (this.correctionMethod === 'Discard')          newValue = 'Discarded';
    if (this.correctionMethod === 'LastGoodValue')    newValue = 12.3;
    if (this.correctionMethod === 'Interpolate')      newValue = 12.5;
    const log: ModificationHistory = {
      mRID: `MOD-${Math.floor(Math.random()*10000)}`,
      timestamp: new Date().toLocaleString(),
      modifiedBy: 'Jesper1107',
      actionType: this.correctionMethod,
      variable: this.selectedDQVariable,
      originalValue: row.value,
      newValue,
      reason: 'Handmatige correctie via Data Tabel'
    };
    this.modHistory.unshift(log);
    this.isCorrectedRow.add(row.timestamp);
    this.isCorrectingIssue = false;
    this.selectedIssue = null;
  }

  openTableRowCorrection(row: DataTableRow) {
    // Zet als selected issue zodat de correctie modal werkt
    this.selectedIssue = {
      id: 'TABLE-ROW',
      timestamp: row.timestamp,
      variable: this.selectedDQVariable,
      value: row.value,
      type: row.flag as any,
      description: row.description
    };
    this.manualCorrectionValue = typeof row.value === 'number' ? row.value : 0;
    this.isCorrectingIssue = true;
  }

  // VALIDATIE REGELS BEHEER
  isAddingValidationRule: boolean = false;
  isEditingValidationRule: boolean = false;
  editingRuleIndex: number = -1;

  newValidationRule: ValidationRuleExtended = this.emptyValidationRule();

  emptyValidationRule(): ValidationRuleExtended {
    return {
      mRID: '', name: '', unit: '°C',
      expectedInterval: 15, maxMissingSignals: 4,
      minValue: 0, maxValue: 100,
      movingMeanWindow: 5, controlLimitFactor: 3,
      crossCheckEnabled: false, crossCheckVariable: '', crossCheckOperator: 'must_be_less_than'
    };
  }

  openAddValidationRule() {
    this.newValidationRule = this.emptyValidationRule();
    this.newValidationRule.mRID = `VAL-${String(this.validationRulesExtended.length + 1).padStart(2, '0')}`;
    this.isEditingValidationRule = false;
    this.isAddingValidationRule = true;
  }

  openEditValidationRule(index: number) {
    this.newValidationRule = { ...this.validationRulesExtended[index] };
    this.editingRuleIndex = index;
    this.isEditingValidationRule = true;
    this.isAddingValidationRule = true;
  }

  saveValidationRule() {
    if (this.isEditingValidationRule) {
      this.validationRulesExtended[this.editingRuleIndex] = { ...this.newValidationRule };
    } else {
      this.validationRulesExtended.push({ ...this.newValidationRule });
    }
    this.isAddingValidationRule = false;
  }

  deleteValidationRule(index: number) {
    if (confirm('Delete validation rule?')) {
      this.validationRulesExtended.splice(index, 1);
    }
  }

  cancelValidationRule() { this.isAddingValidationRule = false; }
  
  availableVariableNames: string[] = ['Temperatuur Aanvoer Warm', 'Flow Hoofdleiding', 'Druk Bronnen', 'Temp Retour Koud', 'Temp Aanvoer Koud', 'Flow Bronpomp'];
  availableUnits: string[] = ['°C', 'm³/h', 'bar', 'kW', 'MWh', 'm³'];

  // CLUSTER TREE
  clusterTree: ClusterNode[] = [
    { 
      id: 'C-00', name: 'Campus Drachten', type: 'Campus', parentId: null, scopeId: 'campus', expanded: true,
      children: [
        { 
          id: 'G-01', name: 'Building 1 (HQ)', type: 'Gebouw', parentId: 'C-00', scopeId: 'gebouw1', expanded: false,
          children: [
            { id: 'A-11', name: 'Warmtepomp 1.1', type: 'Asset', parentId: 'G-01', scopeId: 'gebouw1_wp1' },
            { id: 'A-12', name: 'Dry Cooler 1', type: 'Asset', parentId: 'G-01', scopeId: 'gebouw1_dc1' },
            { id: 'A-13', name: 'Bronpomp Koud', type: 'Asset', parentId: 'G-01', scopeId: 'gebouw1_bk' }
          ]
        },
        { 
          id: 'G-02', name: 'Building 2 (Lab)', type: 'Gebouw', parentId: 'C-00', scopeId: 'gebouw2', expanded: false,
          children: [
            { id: 'A-21', name: 'Warmtepomp 2.1', type: 'Asset', parentId: 'G-02', scopeId: 'gebouw2_wp1' },
            { id: 'A-22', name: 'Warmtepomp 2.2', type: 'Asset', parentId: 'G-02', scopeId: 'gebouw2_wp2' },
            { id: 'A-23', name: 'TSA Unit', type: 'Asset', parentId: 'G-02', scopeId: 'gebouw2_tsa' }
          ]
        },
        { id: 'G-03', name: 'Gebouw 3 (Opslag)', type: 'Gebouw', parentId: 'C-00', scopeId: 'gebouw3', children: [] },
        { id: 'G-04', name: 'Gebouw 4 (Productie)', type: 'Gebouw', parentId: 'C-00', scopeId: 'gebouw4', children: [] },
        { id: 'G-05', name: 'Gebouw 5 (Facilitair)', type: 'Gebouw', parentId: 'C-00', scopeId: 'gebouw5', children: [] },
      ]
    }
  ];
  newCluster: ClusterNode = { id: '', name: '', type: 'Gebouw', parentId: '', scopeId: '' };

  // SETTINGS
  reportSchedules: ReportSchedule[] = [ { mRID: 'SCH-001', starttime: '2026-01-01', installation: 'WKO Campus', profile: 'Standaard Analyse', status: true, length: '12 Maanden', emailTemplate: 'Maandrapportage Directie', contactPerson: 'Theun Prins', scheme: 'Maandelijks (1e dag)', addReport: true } ];
  
  newSchedule: ReportSchedule = { mRID: '', starttime: '', installation: 'WKO Campus', profile: 'Standaard Analyse', status: true, length: '', emailTemplate: 'Maandrapportage Directie', contactPerson: 'Theun Prins', scheme: 'Maandelijks', addReport: true };

  bindingMode: 'installation' | 'profile' = 'installation';

  // Dropdowns voor installaties (gegroepeerd)
  installationGroups = [
      {
          groupName: '📁 Clusters (Multiple Installations)',
          items: ['Campus Drachten Totaal', 'Cluster Noord-Zuid', 'Alle Warmtepompen']
      },
      {
          groupName: '🏢 Individual Installations',
          items: ['Building 1 (HQ)', 'Building 2 (Lab)', 'Gebouw 3 (Opslag)', 'Gebouw 4 (Productie)', 'Gebouw 5 (Facilitair)']
      }
  ];

  // DATA VOOR DROPDOWNS & CHECKBOXES
  optProfiles = [
      'Mandatory Reporting', 
      'Uitgebreid Technisch', 
      'Well Field Analysis', 
      'Cluster Performance (Buildings)', 
      'Energiebalans Totaal (Cluster)', 
      'Management Samenvatting'
  ];

  clusterOptions = [
      'Radboudumc Campus Totaal', 
      'Cluster Noord (Research)', 
      'Cluster Zuid (Ziekenhuis)',
      'WKO 5-Doubletten'
  ];

  availableVisualizations = [
      'Campus Overview (Map)', 
      'Trend Grafiek (Line)', 
      'Data Tabel (Grid)', 
      'KPI Dashboard'
  ];
  
  optTemplates = ['Maandrapportage Directie', 'Technische Dienst', 'Provincie Rapport', 'Interne Review'];
  optContacts = ['Theun Prins', 'Jesper Fischer', 'Yasmin Prins', 'Service Desk', 'Overheid Loket'];
  optSchemes = ['Dagelijks', 'Wekelijks (Maandag)', 'Maandelijks (1e dag)', 'Jaarlijks'];
  optPositions = ['Hoofdscherm (Top)', 'Hoofdscherm (Bottom)', 'Detail Paneel', 'Full-Screen Popup', 'Sidebar Widget'];
  optTriggers = ['OnLoad', 'Manual (Click)', 'Data Alert', 'TimeBased', 'OnHover'];
  optVisualizations = ['Campus Overview (Map)', 'Gebouw Schema (P&ID)', 'Energiebalans (Sankey)', 'COP Trendgrafiek', 'Heatmap Bodem'];

  // VISUALIZATION BINDING DATA
  visBindings: VisualizationBinding[] = [
      { 
          mRID: 'VIS-101', 
          position: 'Hoofdscherm (Top)', 
          trigger: 'OnLoad', 
          refreshRate: 60,
          scopeMode: 'clusters',
          clusters: ['Radboudumc Campus Totaal'],
          profiles: [],
          visualizations: ['Campus Overview (Map)']
      }
  ];

  newBinding: VisualizationBinding = { 
      mRID: '', 
      position: 'Hoofdscherm (Top)', 
      trigger: 'OnLoad', 
      refreshRate: 30,
      scopeMode: 'profiles',
      clusters: [],
      profiles: [],
      visualizations: []
  };

  // BINDING FUNCTIES
  openAddBinding() { 
      this.newBinding = { 
          mRID: `VIS-${Math.floor(Math.random() * 1000)}`, 
          position: 'Hoofdscherm (Top)', 
          trigger: 'OnLoad', 
          refreshRate: 60,
          scopeMode: 'profiles',
          clusters: [],
          profiles: [],
          visualizations: []
      }; 
      this.isAddingBinding = true; 
  }

  get isBindingValid(): boolean {
      const hasVis = this.newBinding.visualizations.length > 0;
      const hasScope = this.newBinding.scopeMode === 'profiles'
          ? this.newBinding.profiles.length > 0
          : this.newBinding.clusters.length > 0;
      return hasVis && hasScope;
  }

  onScopeModeChange() {
      // Reset de niet-actieve lijst bij wisselen van modus
      if (this.newBinding.scopeMode === 'profiles') {
          this.newBinding.clusters = [];
      } else {
          this.newBinding.profiles = [];
      }
  }

  // LOGICA
  
  get activeJaarRapport(): AnalyseData[] {
    if (this.selectedScope.includes('_')) {
        const parentScope = this.selectedScope.split('_')[0]; 
        let parentData: AnalyseData[] = [];
        switch(parentScope) {
            case 'gebouw1': parentData = this.jaarRapportGebouw1; break;
            case 'gebouw2': parentData = this.jaarRapportGebouw2; break;
            case 'gebouw3': parentData = this.jaarRapportGebouw3; break;
            case 'gebouw4': parentData = this.jaarRapportGebouw4; break;
            case 'gebouw5': parentData = this.jaarRapportGebouw5; break;
            default: parentData = this.baseData;
        }
        return parentData.map(d => ({ ...d, onttrokken_m3: Math.round(d.onttrokken_m3 * 0.4), energie_verbruik_mwh: parseFloat((d.energie_verbruik_mwh * 0.4).toFixed(1)) }));
    }
    switch (this.selectedScope) {
      case 'gebouw1': return this.jaarRapportGebouw1;
      case 'gebouw2': return this.jaarRapportGebouw2;
      case 'gebouw3': return this.jaarRapportGebouw3;
      case 'gebouw4': return this.jaarRapportGebouw4;
      case 'gebouw5': return this.jaarRapportGebouw5;
      default: return this.baseData;
    }
  }

  get comparisonData() {
    const buildings = [
        {name: 'Gebouw 1 (Hoofd)', data: this.jaarRapportGebouw1},
        {name: 'Building 2 (Lab)', data: this.jaarRapportGebouw2},
        {name: 'Gebouw 3 (Opslag)', data: this.jaarRapportGebouw3},
        {name: 'Gebouw 4 (Prod)', data: this.jaarRapportGebouw4},
        {name: 'Gebouw 5 (Facil)', data: this.jaarRapportGebouw5}
    ];
    return buildings.map(b => {
        const totalFlow = b.data.reduce((sum, item) => sum + item.onttrokken_m3, 0);
        const totalEnergy = b.data.reduce((sum, item) => sum + item.energie_verbruik_mwh, 0);
        const spf = totalEnergy > 0 ? parseFloat((totalFlow / (totalEnergy * 10)).toFixed(1)) : 0;
        return { name: b.name, flow: totalFlow, energy: totalEnergy.toFixed(1), spf: spf };
    });
  }

  get scopeTitle(): string { 
    if (this.selectedScope === 'campus') return 'Totaal Campus'; 
    return this.selectedNodeName; 
  }


  // --- MODULE 1 & 4: RAPPORTAGE DATA ---

  // --- ANALYSE & RAPPORTAGE STATE (AANGEPAST) ---
  
  // 1. De Keuzelijsten
  selectedReportType: string = 'Cluster Performance (Buildings)';
  reportTypes: string[] = [
      'Mandatory Reporting', 
      'Cluster Performance (Buildings)', 
      'Well Field Analysis (Wells)', 
      'Permit Limits'
  ];

  selectedPeriod: string = 'Afgelopen Jaar (2025)';
  periodOptions: string[] = [
      'Huidige Maand', 
      'Afgelopen Maand', 
      'Huidige Jaar (YTD)', 
      'Afgelopen Jaar (2025)', 
      'Afgelopen 5 Jaar'
  ];

  // 2. Data Getters (Deze had je al, maar controleer of ze erin staan)
  
  // Data voor 'Cluster Performance'
  get clusterPerformanceData() {
    return [
        { name: 'Gebouw A (Hoofd)', area: 25000, heat: 120, cold: 80, elec: 45000, spf: 4.4, cop: 4.5, weii: 130, co2f: 0.35, co2: 15750 },
        { name: 'Gebouw B (Lab)', area: 12000, heat: 95, cold: 110, elec: 32000, spf: 3.9, cop: 4.1, weii: 145, co2f: 0.35, co2: 11200 },
        { name: 'Gebouw C (Opslag)', area: 8500, heat: 40, cold: 10, elec: 12000, spf: 5.1, cop: 5.2, weii: 85, co2f: 0.35, co2: 4200 },
        { name: 'Gebouw D (Prod)', area: 18000, heat: 210, cold: 190, elec: 68000, spf: 3.5, cop: 3.8, weii: 180, co2f: 0.35, co2: 23800 }
    ];
  }

  // Data voor 'Well Field Analysis'
  get wellAnalysisData() {
      return [
          { id: 'Cold Well 1', status: 'Active', flow: 150, press: 1.2, temp: 7.5, cap: 125, dev: 0.0 },
          { id: 'Cold Well 2', status: 'Active', flow: 148, press: 1.3, temp: 7.6, cap: 113, dev: -9.6 },
          { id: 'Warm Well 1', status: 'Active', flow: 152, press: 1.1, temp: 16.8, cap: 138, dev: 10.4 },
          { id: 'Warm Well 2', status: 'Maintenance', flow: 0, press: 0.0, temp: 16.5, cap: 0, dev: 0.0 }
      ];
  }

  // Data voor 'Vergunning'
get permitData() {
      return [
          { cat: 'Flow Rates', param: 'Max. Hourly Flow', val: 412.5, limit: '1.900 m³/h' },
          { cat: '',           param: 'Max. Daily Flow', val: 153741, limit: '45.600 m³/d' }, // Let op: De daggrenzen lijken in de bron maataantallen te zijn
          { cat: '',           param: 'Max. Monthly Flow', val: 153741.5, limit: '701.538 m³/mo' },
          { cat: '',           param: 'Max. Annual Flow', val: 810123, limit: '4.728.077 m³/yr' },
          { cat: 'Thermal',    param: 'Max. Infiltration Temp', val: 24.0, limit: '25,0 °C' },
          { cat: 'Efficiency', param: 'Min. Productivity', val: 0.00612, limit: '≥ 0,00465 MWh/m³' },
          { cat: 'Maintenance',param: 'Max. Purge (Spui)', val: 1739.0, limit: '15.200 m³/yr' },
      ];
  }


  // Acties
  openModule(moduleName: 'ates' | 'ems') { this.currentView = moduleName; if(moduleName === 'ates') { this.startSimulation(); this.resetView(); } }
  setAtesPage(page: string) { 
    this.activeAtesPage = page; 
    if (page === 'report-schedule') this.showReportingMenu = true;
    if (['settings-visualisation', 'settings-validation', 'settings-history', 'settings-scheme', 'instellingen', 'settings-cluster'].includes(page)) this.showSettingsMenu = true;
  }
  toggleReporting() { this.showReportingMenu = !this.showReportingMenu; }
  toggleSettings() { this.showSettingsMenu = !this.showSettingsMenu; }
  
  selectScope(scope: any) { this.selectedScope = scope; this.cd.detectChanges(); }

 resetView() {
    this.selectedScope = 'campus';
    this.selectedNodeName = 'Campus Drachten';
    this.selectedNodeType = 'Campus';
    this.showDataQuality = false; 
    this.cd.detectChanges();
  }
 selectNode(node: ClusterNode) {
    this.selectedScope = node.scopeId;
    this.selectedNodeName = node.name;
    this.selectedNodeType = node.type;
    this.showDataQuality = false; // Reset resultaat
    // Optioneel: reset naar defaults
    this.selectedFrequency = '15 minuten'; 
    this.selectedTimeRange = 'Afgelopen maand';
    this.cd.detectChanges();
  }
  toggleNode(node: ClusterNode) { node.expanded = !node.expanded; }
  
  openAddCluster() { this.newCluster = { id: `C-${Math.floor(Math.random()*1000)}`, name: '', type: 'Gebouw', parentId: 'C-00', scopeId: 'new' }; this.isAddingCluster = true; }
  saveCluster() { this.clusterTree[0].children?.push({...this.newCluster, children: []}); this.isAddingCluster = false; }
  cancelCluster() { this.isAddingCluster = false; }

  openAddSchedule() { this.newSchedule = { mRID: `SCH-${Math.floor(Math.random()*1000)}`, starttime: new Date().toISOString().split('T')[0], installation: 'WKO Campus', profile: 'Standaard Analyse', status: true, length: '12 Maanden', emailTemplate: 'Maandrapportage Directie', contactPerson: 'Jesper Fischer', scheme: 'Maandelijks', addReport: true }; this.isAddingSchedule = true; }
  saveSchedule() { this.reportSchedules.push({...this.newSchedule}); this.isAddingSchedule = false; }
  cancelSchedule() { this.isAddingSchedule = false; }
  deleteSchedule(mRID: string) { if(confirm('Delete?')) { this.reportSchedules = this.reportSchedules.filter(s => s.mRID !== mRID); } }

 
  saveBinding() { 
      if (!this.isBindingValid) return;
      this.visBindings.push({ ...this.newBinding, profiles: [...this.newBinding.profiles], clusters: [...this.newBinding.clusters], visualizations: [...this.newBinding.visualizations] }); 
      this.isAddingBinding = false; 
  }
  cancelBinding() { this.isAddingBinding = false; }
  deleteBinding(mRID: string) { if(confirm('Delete?')) { this.visBindings = this.visBindings.filter(b => b.mRID !== mRID); } }

  openIssueList() { this.isViewingIssues = true; }
  closeIssueList() { this.isViewingIssues = false; }
  openCorrectionDialog(issue: DataIssue) { this.selectedIssue = issue; this.isCorrectingIssue = true; this.manualCorrectionValue = typeof issue.value === 'number' ? issue.value : 0; }
  cancelCorrection() { this.isCorrectingIssue = false; this.selectedIssue = null; }
  applyCorrection() {
    if (!this.selectedIssue) return;
    let newValue: any = this.manualCorrectionValue;
    if (this.correctionMethod === 'ReplaceWithZero') newValue = 0;
    if (this.correctionMethod === 'Discard') newValue = 'Discarded';
    if (this.correctionMethod === 'LastGoodValue') newValue = 14.2;
    if (this.correctionMethod === 'Interpolate') newValue = 14.5;
    const newLog: ModificationHistory = { mRID: `MOD-${Math.floor(Math.random() * 10000)}`, timestamp: new Date().toLocaleString(), modifiedBy: 'Jesper1107', actionType: this.correctionMethod, variable: this.selectedIssue.variable, originalValue: this.selectedIssue.value, newValue: newValue, reason: 'Handmatige correctie via Dashboard' };
    this.modHistory.unshift(newLog);
    this.detectedIssues = this.detectedIssues.filter(i => i.id !== this.selectedIssue!.id);
    this.qualityReport.qualityScore = parseFloat((this.qualityReport.qualityScore + 0.1).toFixed(1));
    this.isCorrectingIssue = false; if (this.detectedIssues.length === 0) this.isViewingIssues = false;
  }

// --- MOD 4 GRAPH LOGIC (Gecorrigeerd: Reset Axis State) ---

  generateMockData(type: string, subType: string = ''): any[] {
    const data: any[] = [];
    const now = new Date().getTime();
    
    // Histogram: 10 vaste bakjes
    // Duration: 100 punten om de curve te tekenen
    // Scatter/Time: 50 punten
    const points = type === 'Histogram' ? 10 : (type === 'DurationCurve' ? 100 : 50); 

    // Tijdelijke opslag voor Duration Curve
    let tempValues: number[] = [];

    for (let i = 0; i < points; i++) {
        if (type === 'TimeSeries') {
            const time = now + (i * 3600000); 
            let val;
            if (subType === 'warm') val = 17 + (Math.random() * 2 - 1);
            else val = 7 + (Math.random() * 2 - 1);
            data.push([time, parseFloat(val.toFixed(2))]);
        } 
        else if (type === 'XYScatter') {
            // Temperatuur: -20 tot +30
            const temp = -20 + Math.floor(Math.random() * 51); 
            // V-vormige energiecurve
            const energy = Math.abs(temp - 15) * 5 + Math.random() * 20; 
            data.push([temp, Math.round(energy)]);
        }
        else if (type === 'DurationCurve') {
            // Verzamel willekeurige vermogens
            tempValues.push(Math.floor(Math.random() * 8000));
        }
        else if (type === 'Histogram') {
            // Willekeurige uren per bin
            data.push(Math.floor(Math.random() * 800));
        }
    }

    if (type === 'DurationCurve') {
        // Sorteer van hoog naar laag (TypeScript fix)
        tempValues.sort((a: number, b: number) => b - a);
        
        // Verdeel over 8760 uur (0 tot 8760)
        tempValues.forEach((val, index) => {
            const hour = Math.round((index / (points - 1)) * 8760);
            data.push([hour, val]);
        });
    }
    
    return data;
  }

  setGraphType(type: string) {
    this.selectedGraphType = type;
    if (!this.chartInstance) return;

    // 1. Verwijder OUDE series (Hard Reset)
    while (this.chartInstance.series.length > 0) {
        this.chartInstance.series[0].remove(false);
    }

    let chartConfig: any = {};

    // 2. Definieer de SPECIFIEKE instellingen per type
    if (type === 'TimeSeries') {
        chartConfig = {
            chart: { type: 'spline',  },
            title: { text: 'Temperatuur Bronnen' },
            xAxis: { 
                type: 'datetime', 
                title: { text: 'Tijd' }, 
                categories: null, 
                min: undefined, 
                max: undefined 
            },
            yAxis: { title: { text: 'Temperatuur (°C)' } },
            series: [
                { name: 'Warme Bron', data: this.generateMockData(type, 'warm'), color: '#dc2626' },
                { name: 'Koude Bron', data: this.generateMockData(type, 'koud'), color: '#2563eb' }
            ]
        };
        this.chartInstance.update(chartConfig, true, true, true);
    } 
    else if (type === 'XYScatter') {
        this.http.get('ATES_Dagtotalen_Met_Temperatuur.csv', { responseType: 'text' })
            .subscribe({
                next: (csvData: string) => {
                    const lines = csvData.split(/\r?\n/);
                    const heatPoints: any[] = [];
                    const coldPoints: any[] = [];

                    for (let i = 1; i < lines.length; i++) {
                        const line = lines[i].trim();
                        if (line.length > 0) {
                            const cols = line.split(',');
                            if (cols.length >= 4) {
                                const coldVal = parseFloat(cols[1]);
                                const heatVal = parseFloat(cols[2]);
                                const tempVal = parseFloat(cols[3]);
                                if (!isNaN(tempVal)) {
                                    if (heatVal > 0) heatPoints.push([tempVal, heatVal]);
                                    if (coldVal > 0) coldPoints.push([tempVal, coldVal]);
                                }
                            }
                        }
                    }

                    const heatTrend = this.calculateTrendline(heatPoints);
                    const coldTrend = this.calculateTrendline(coldPoints);

                    const scatterConfig: any = {
                        chart: { type: 'scatter', height: 700 },
                        title: { text: 'Energieverbruik vs. Buitentemperatuur' },
                        xAxis: { 
                            type: 'linear', // Forceert een normale getallenlijn ipv tijd
                            title: { text: 'Buitentemperatuur (°C)' },
                            labels: { format: '{value}' }, // Zorgt dat er gewoon "10" staat ipv een datum
                            gridLineWidth: 1,
                            min: undefined,
                            max: undefined,
                            dateTimeLabelFormats: { month: '%b', year: '%Y' } // Reset eventuele tijd-formaten
                        },
                        yAxis: { title: { text: 'Energieverbruik (MWh/dag)' }, min: 0 },
                        series: [
                            { 
                                type: 'scatter', 
                                name: 'Warmtevraag (Meting)', 
                                data: heatPoints, 
                                color: 'rgba(220, 38, 38, 0.5)' 
                            },
                            { 
                                type: 'line', 
                                name: 'Trend Warmte', 
                                data: heatTrend, 
                                color: '#dc2626', 
                                lineWidth: 2, 
                                marker: { enabled: false } 
                            },
                            { 
                                type: 'scatter', 
                                name: 'Koudevraag (Meting)', 
                                data: coldPoints, 
                                color: 'rgba(37, 99, 235, 0.5)' 
                            },
                            { 
                                type: 'line', 
                                name: 'Trend Koude', 
                                data: coldTrend, 
                                color: '#2563eb', 
                                lineWidth: 2, 
                                marker: { enabled: false } 
                            }
                        ]
                    };
                    
                    if (this.chartInstance) {
                        // true, true, true forceert een volledige redraw van de assen
                        this.chartInstance.update(scatterConfig, true, true, true);
                    }
                }
            });
    }
    else if (type === 'DurationCurve') {
    // We laden de daggegevens uit de public map
    this.http.get('ATES_Dagtotalen_Met_Temperatuur.csv', { responseType: 'text' })
        .subscribe({
            next: (csvData: string) => {
                const lines = csvData.split(/\r?\n/);
                const heatValues: number[] = [];
                const coldValues: number[] = [];

                // 1. Verzamel alle dagwaardes (skip header)
                for (let i = 1; i < lines.length; i++) {
                    const line = lines[i].trim();
                    if (line.length > 0) {
                        const cols = line.split(',');
                        if (cols.length >= 3) {
                            const coldVal = parseFloat(cols[1]);
                            const heatVal = parseFloat(cols[2]);
                            
                            // Alleen waardes > 0 toevoegen (optioneel, maar gebruikelijk voor duurkromme)
                            if (!isNaN(heatVal)) heatValues.push(heatVal);
                            if (!isNaN(coldVal)) coldValues.push(coldVal);
                        }
                    }
                }

                // 2. Sorteer beide reeksen onafhankelijk van HOOG naar LAAG
                heatValues.sort((a, b) => b - a);
                coldValues.sort((a, b) => b - a);

                // 3. Maak de configuratie
                const durationConfig: any = {
                    chart: { 
                        type: 'areaspline', 
                        height: 700, // Lekker hoog zoals afgesproken
                        backgroundColor: '#ffffff'
                    },
                    title: { text: 'Belastingduurkromme Radboudumc (Dagresolutie)' },
                    subtitle: { text: 'Gegevens per dag gesorteerd op omvang (366 dagen)' },
                    xAxis: { 
                        type: 'linear', 
                        title: { text: 'Aantal Dagen (gesorteerd)' },
                        tickInterval: 50, // Hulplijn elke 50 dagen
                        min: 1,
                        max: 366
                    },
                    yAxis: { 
                        title: { text: 'Energieverbruik (MWh/dag)' },
                        min: 0,
                        gridLineWidth: 1
                    },
                    tooltip: { 
                        shared: true,
                        headerFormat: '<b>Dag-rangorde {point.key}</b><br/>',
                        pointFormat: '<span style="color:{series.color}">\u25CF</span> {series.name}: <b>{point.y:.1f} MWh</b><br/>'
                    },
                    plotOptions: {
                        areaspline: {
                            fillOpacity: 0.35, // Zorgt voor het mooie overlap-effect
                            lineWidth: 2,
                            marker: { enabled: false } // Geen bolletjes (te druk bij 366 punten)
                        }
                    },
                    series: [
                        { 
                            name: 'Warmtevraag (MWh/dag)', 
                            data: heatValues.map((v, i) => [i + 1, v]), 
                            color: '#dc2626' // Rood
                        },
                        { 
                            name: 'Koudevraag (MWh/dag)', 
                            data: coldValues.map((v, i) => [i + 1, v]), 
                            color: '#2563eb' // Blauw
                        }
                    ]
                };
                
                if (this.chartInstance) {
                    this.chartInstance.update(durationConfig, true, true, true);
                }
            },
            error: (err) => console.error('Fout bij laden daggegevens voor duurkromme:', err)
        });
}
    else if (type === 'Histogram') {
        chartConfig = {
            chart: { type: 'column' },
            title: { text: 'Flow Frequency Distribution' },
            xAxis: { 
                type: 'category', 
                title: { text: 'Flow Range (m³/h)' },
                categories: ['0-10', '10-20', '20-30', '30-40', '40-50', '50-60', '60-70', '70-80', '80-90', '90-100'],
                min: undefined, 
                max: undefined 
            },
            yAxis: { title: { text: 'Aantal Uren' } },
            series: [{ name: 'Uren', data: this.generateMockData(type), color: '#7c3aed' }]
        };
        this.chartInstance.update(chartConfig, true, true, true);
    }
}
  // --- AANGEPASTE NGONINIT OM UPDATE CONFLICT TE VOORKOMEN ---
  ngOnInit() { 
      this.startSimulation(); 
      this.loadBalanceData();
      setInterval(() => { 
          // Update getallen voor het dashboard
          const x = (new Date()).getTime(); 
          this.solarPower = parseFloat((45 + Math.random() * 2).toFixed(1)); 
          this.evTotalLoad = parseFloat((40 + Math.random() * 5).toFixed(1)); 
          
          const yWarm = 14 + Math.random(); 
          const yKoud = 8 + Math.random(); 
          
          let totalFlow = 0; 
          this.bronnen.forEach(bron => { 
              if (bron.status === 'In Bedrijf') { 
                  bron.druk = Math.floor(210 + Math.random() * 20); 
                  bron.flow = parseFloat((28 + Math.random() * 2).toFixed(1)); 
                  bron.temp = parseFloat((bron.type === 'warm' ? yWarm : yKoud).toFixed(1)); 
                  totalFlow += bron.flow; 
              } 
          }); 
          this.atesTotalFlow = parseFloat(totalFlow.toFixed(1)); 

          // BELANGRIJK: Update de grafiek ALLEEN als we op de 'proces' pagina zijn (Live Trend).
          // Als we op 'analyse' zijn, mag deze interval de grafiek NIET overschrijven.
          if (this.currentView === 'ates' && this.activeAtesPage === 'proces' && this.chartInstance) { 
              // Check of de grafiek wel in 'spline' modus staat (veiligheid)
              if(this.chartInstance.series.length > 0 && this.chartInstance.series[0].type === 'spline') {
                  this.chartInstance.series[0].addPoint([x, yWarm], true, true); 
                  if(this.chartInstance.series[1]) this.chartInstance.series[1].addPoint([x, yKoud], true, true); 
              }
          } 
          this.cd.detectChanges(); 
      }, 1000); 
  }

  bronnen: Bron[] = [ { id: 'W01', type: 'warm', status: 'In Bedrijf', druk: 222, flow: 29, temp: 14.0, kleur: '#ef4444' }, { id: 'W02', type: 'warm', status: 'Rust', druk: 215, flow: 0, temp: 13.8, kleur: '#ef4444' }, { id: 'K01', type: 'koud', status: 'In Bedrijf', druk: 210, flow: 28, temp: 8.1, kleur: '#3b82f6' }, { id: 'K02', type: 'koud', status: 'Rust', druk: 205, flow: 0, temp: 7.9, kleur: '#3b82f6' } ];
  chartOptions: Highcharts.Options = { chart: { type: 'spline', animation: true, marginRight: 10, height: 250 }, title: { text: undefined }, xAxis: { type: 'datetime', tickPixelInterval: 150 }, yAxis: { title: { text: 'Temp (°C)' }, plotLines: [{ value: 0, width: 1, color: '#808080' }] }, series: [{ type: 'spline', name: 'Warme Bron', data: [], color: '#dc2626' }, { type: 'spline', name: 'Koude Bron', data: [], color: '#2563eb' }], credits: { enabled: false } };
  chartCallback: Highcharts.ChartCallbackFunction = (chart) => { this.chartInstance = chart; };
  meldingen = [ { actief: '30-11-2025 00:44:37', loc: 'YP Your Partner', inst: 'CARS 8 Monitor', alarm: 'Too many config...', status: 'Opgeheven', urg: 3 }, { actief: '29-11-2025 11:14:31', loc: 'YP Your Partner', inst: 'CARS 8 Monitor', alarm: 'Rabbit Consumer missing', status: 'Opgeheven', urg: 3 } ];

  corrigeerData() { const now = new Date(); if (confirm(`⚠️ Data Validation\n\nDo you want to correct the deviation at ${now.getHours()}:${now.getMinutes()} ?`)) { this.isCorrecting = true; this.cd.detectChanges(); setTimeout(() => { this.dqGaps = 0; this.dqSpikes = 0; this.isCorrecting = false; this.cd.detectChanges(); }, 2000); } }
pdfConfig = {
      pdfMaxColumns: 20,
      pdfMaxRows: 1000,
      pdfMaxCharacters: 50,
      pdfOrientation: 'Landscape' // of 'Portrait'
  };


  toggleExportMenu() { this.showExportMenu = !this.showExportMenu; }

  openExportModal() { 
      this.showExportMenu = false; // Menu sluiten
      this.showExportModal = true; // Modal openen
  }


  genererenRapport() { 
      this.showExportModal = false; // Sluit modal
      this.rapportStatus = 'loading'; 
      this.cd.detectChanges(); 
      
      setTimeout(() => { 
          // Gebruik de oriëntatie uit de config (l = landscape, p = portrait)
          const orientation = this.pdfConfig.pdfOrientation === 'Landscape' ? 'l' : 'p';
          const doc = new jsPDF(orientation); 
          
          doc.setFillColor(127, 29, 29); 
          doc.rect(0, 0, 297, 20, 'F'); 
          doc.setTextColor(255, 255, 255); 
          doc.setFontSize(16); 
          doc.text('CARS Analyse Rapport', 14, 13); 
          
          // ... (rest van je bestaande PDF logica hieronder blijft hetzelfde) ...
          doc.setTextColor(0, 0, 0); 
          doc.setFontSize(12); 
          doc.text(`Scope: ${this.scopeTitle}`, 14, 30); 
          
          // Gebruik autoTable zoals je al deed
          const columns = [ { header: 'Date', dataKey: 'col1' }, { header: 'Onttrokken\n(m3)', dataKey: 'col2' }, { header: 'Ret Koel\n(m3)', dataKey: 'col3' }, { header: 'Ret Warm\n(m3)', dataKey: 'col4' }, { header: 'Ret Tot\n(m3)', dataKey: 'col5' }, { header: 'Max Deb\n(m3/h)', dataKey: 'col6' }, { header: 'Spui\n(m3)', dataKey: 'col7' }, { header: 'Max Tr\n(°C)', dataKey: 'col8' }, { header: 'Tk In\n(°C)', dataKey: 'col9' }, { header: 'Tk Uit\n(°C)', dataKey: 'col10' }, { header: 'Tw In\n(°C)', dataKey: 'col11' }, { header: 'Tw Uit\n(°C)', dataKey: 'col12' }, { header: 'E Koud\n(MWh)', dataKey: 'col13' }, { header: 'E Warm\n(MWh)', dataKey: 'col14' }, { header: 'E Verb\n(MWh)', dataKey: 'col15' }, { header: 'Prod', dataKey: 'col16' } ]; 
          const body = this.activeJaarRapport.map(r => ({ col1: r.datum, col2: r.onttrokken_m3.toLocaleString(), col3: r.retour_koel_m3.toLocaleString(), col4: r.retour_warm_m3.toLocaleString(), col5: r.retour_totaal_m3.toLocaleString(), col6: r.max_debiet_m3h, col7: r.gespuid_m3, col8: r.max_temp_retour, col9: r.gem_temp_ont_koel, col10: r.gem_temp_ret_koel, col11: r.gem_temp_ont_warm, col12: r.gem_temp_ret_warm, col13: r.energie_koude_mwh.toFixed(1), col14: r.energie_warmte_mwh.toFixed(1), col15: r.energie_verbruik_mwh.toFixed(1), col16: r.productiviteit })); 
          autoTable(doc, { columns: columns, body: body, startY: 40, styles: { fontSize: 6, cellPadding: 2, overflow: 'linebreak' }, headStyles: { fillColor: [127, 29, 29] } }); 
          
          doc.save(`Analyse_${this.selectedScope}.pdf`); 
          
          this.rapportStatus = 'success'; 
          this.cd.detectChanges(); 
          setTimeout(() => { this.rapportStatus = 'idle'; this.cd.detectChanges(); }, 3000); 
      }, 1500); 
  }

  startSimulation() { const time = (new Date()).getTime(); if (this.chartOptions.series) { const d1 = [], d2 = []; for(let i=-20; i<=0; i++) { d1.push({x: time+i*1000, y: 14}); d2.push({x: time+i*1000, y: 8}); } (this.chartOptions.series[0] as any).data = d1; (this.chartOptions.series[1] as any).data = d2; } }

// --- ENERGIE BALANS LOGICA (CORRECT GEPLAATST) ---
  balanceChartOptions: any;
  balanceData: any[] = [];


loadBalanceData() {
   
    const bestandsNaam = 'test3.csv'; 

    this.http.get(bestandsNaam, { responseType: 'text' })
      .subscribe({
        next: (data: any) => {
          const lines = data.split(/\r?\n/);
          
          // 1. Data voor de fijne lijn (Kwartierwaardes)
          const balanceSeries: any[] = [];
          let cumulativeBalance = 0;

          // 2. Data voor de dagstaven (Aggregeren)
          const dailyTotals: { [key: string]: { heat: number, cold: number, timestamp: number } } = {};

          for (let i = 1; i < lines.length; i++) {
            const line = lines[i].trim();
            if (line.length > 0) {
              const cols = line.split(',');

              if (cols.length >= 3) {
                const dateStr = cols[0].trim(); 
                const coldVal = parseFloat(cols[1]); 
                const heatVal = parseFloat(cols[2]); 

                // Datum parsen
                const parts = dateStr.split(/[- :]/); // Split op - of : of spatie
                const timestamp = new Date(dateStr).getTime();

                // Groeperen per dag (YYYY-MM-DD)
                const dayKey = dateStr.substring(0, 10);

                if (!isNaN(heatVal) && !isNaN(coldVal) && !isNaN(timestamp)) {
                    
                    // A. LIJN (Kwartier data)
                    // Balance = Warmte - Koude
                    cumulativeBalance += (heatVal - coldVal);
                    balanceSeries.push([timestamp, cumulativeBalance]);

                    // B. STAVEN (Dag optelling)
                    if (!dailyTotals[dayKey]) {
                        // Maak de dag aan als die nog niet bestaat
                        // We maken een datum object van middernacht voor de staaf-positie
                        const dayDate = new Date(parts[0] + '-' + parts[1] + '-' + parts[2]);
                        dailyTotals[dayKey] = { 
                            heat: 0, 
                            cold: 0, 
                            timestamp: dayDate.getTime()
                        };
                    }
                    dailyTotals[dayKey].heat += heatVal;
                    dailyTotals[dayKey].cold += coldVal;
                }
              }
            }
          }

          // 3. Omzetten naar Highcharts format
          const dailyHeatSeries = [];
          const dailyColdSeries = [];

          for (const key in dailyTotals) {
              const day = dailyTotals[key];
              
              // WARMTE = POSITIEF (Omhoog)
              dailyHeatSeries.push([day.timestamp, day.heat]);
              
              // KOUDE = NEGATIEF (Omlaag) - Hier zit de truc!
              // We zetten een minteken (-) voor day.cold
              dailyColdSeries.push([day.timestamp, -day.cold]);
          }

          // Sorteren op datum
          dailyHeatSeries.sort((a, b) => a[0] - b[0]);
          dailyColdSeries.sort((a, b) => a[0] - b[0]);
          balanceSeries.sort((a: any, b: any) => a[0] - b[0]);

          this.createBalanceChart(dailyHeatSeries, dailyColdSeries, balanceSeries);
        },
        error: (err) => console.error('Fout bij laden:', err)
      });
  }

  createBalanceChart(heat: any[], cold: any[], balance: any[]) {
    this.balanceChartOptions = {
      chart: { zoomType: 'x', backgroundColor: '#ffffff', borderRadius: 6 },
      title: { text: 'Energiebalans (Dagelijks vs Cumulatief)' },
      xAxis: { 
          type: 'datetime',
          crosshair: true // Handig lijntje dat de muis volgt
      },
      yAxis: [{ 
        // AS 0 (Links): Dagelijkse Volumes
        title: { text: 'Dagelijks Volume (MWh)', style: { color: '#333' } },
        labels: { style: { color: '#333' } },
        // Zorgt dat de 0-lijn duidelijk is
        plotLines: [{ value: 0, width: 2, color: '#000000', zIndex: 10 }] 
      }, { 
        // AS 1 (Rechts): Cumulatieve Lijn
        title: { text: 'Cumulatieve Balance (MWh)', style: { color: '#16a34a' } },
        labels: { style: { color: '#16a34a' } },
        opposite: true
      }],
      tooltip: { 
          shared: true,
          // Zorg dat in de tooltip de koude waarde weer positief lijkt (netter voor de gebruiker)
          valueFormatter: function (val: any) {
              return Math.abs(val).toFixed(1); 
          }
      },
      plotOptions: {
          column: { 
              stacking: 'normal', // Zorgt dat ze netjes ten opzichte van 0 staan
              borderWidth: 0, 
              pointPadding: 0.1 
          } 
      },
      series: [
        {
          name: 'Warmte (Onttrekking)',
          type: 'column',
          yAxis: 0,
          data: heat,
          color: '#dc2626', // Rood
          tooltip: { valueSuffix: ' MWh' }
        },
        {
          name: 'Koude (Onttrekking)',
          type: 'column',
          yAxis: 0,
          data: cold,
          color: '#2563eb', // Blauw
          tooltip: { valueSuffix: ' MWh' }
        },
        {
          name: 'Balance (Totaal)',
          type: 'spline',
          yAxis: 1,
          data: balance,
          color: '#16a34a', // Groen
          lineWidth: 2,
          marker: { enabled: false },
          tooltip: { valueSuffix: ' MWh' }
        }
      ]
    };
  }

// Wiskundige functie voor lineaire regressie
  calculateTrendline(data: any[]): any[] {
    if (data.length < 2) return [];

    const n = data.length;
    let sumX = 0, sumY = 0, sumXY = 0, sumXX = 0;

    data.forEach(p => {
      sumX += p[0];
      sumY += p[1];
      sumXY += p[0] * p[1];
      sumXX += p[0] * p[0];
    });

    const slope = (n * sumXY - sumX * sumY) / (n * sumXX - sumX * sumX);
    const intercept = (sumY - slope * sumX) / n;

    // Bepaal het bereik van de lijn (van koudste naar warmste punt)
    const xMin = Math.min(...data.map(p => p[0]));
    const xMax = Math.max(...data.map(p => p[0]));

    return [
      [xMin, slope * xMin + intercept],
      [xMax, slope * xMax + intercept]
    ];
  }


}