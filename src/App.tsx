import { useState, useEffect } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle,
  Database,
  Play,
  RotateCcw,
  Settings,
  Sliders,
  Terminal,
  ExternalLink,
  Trash2,
  ListFilter,
  FileText,
  Clock,
  Shield,
  Tag,
  ThumbsUp,
  Image as ImageIcon,
  Copy,
  ChevronDown,
  ChevronUp,
  Check
} from 'lucide-react';

interface HealthCheck {
  healthy: boolean;
  internet: boolean;
  configFiles: boolean;
  database: boolean;
  redditCreds: 'configured' | 'default_sandbox' | 'missing';
  outputFolders: boolean;
  scrapers: boolean;
  errors: string[];
}

interface StatusResponse {
  health: HealthCheck;
  appMode: 'dry_run' | 'manual' | 'automatic';
  autoRunScheduler: boolean;
  stats: {
    totalScanned: number;
    pendingQueue: number;
    totalPosted: number;
    totalRejected: number;
  };
}

interface Product {
  productId: string;
  name: string;
  brand: string;
  category: string;
  price: number;
  mrp: number;
  discount: number;
  rating: number;
  reviewCount: number;
  imageUrl: string;
  canonicalUrl: string;
  affiliateUrl: string;
  availability: string;
  scrapeTimestamp: string;
  dealScore: number;
  status: 'idle' | 'queued' | 'posted' | 'rejected';
  rejectionReason?: string;
}

interface QueueItem {
  productId: string;
  queueTimestamp: string;
  status: 'pending' | 'published' | 'failed';
  error?: string;
  product?: Product;
  renderedTitle?: string;
  renderedBody?: string;
}

interface LogItem {
  timestamp: string;
  category: string;
  message: string;
}

export default function App() {
  // Application state
  const [status, setStatus] = useState<StatusResponse | null>(null);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [logs, setLogs] = useState<LogItem[]>([]);
  const [selectedLogCategory, setSelectedLogCategory] = useState<string>('all');
  
  // Configurations state
  const [appConfig, setAppConfig] = useState<any>({});
  const [scoringConfig, setScoringConfig] = useState<any>({});
  const [schedulerConfig, setSchedulerConfig] = useState<any>({});
  const [redditConfig, setRedditConfig] = useState<any>({});
  const [categories, setCategories] = useState<any[]>([]);
  const [expandedItemId, setExpandedItemId] = useState<string | null>(null);
  const [copiedType, setCopiedType] = useState<{[key: string]: boolean}>({});

  // Editing tabs or panels
  const [activeConfigTab, setActiveConfigTab] = useState<'app' | 'scoring' | 'scheduler' | 'reddit' | 'categories'>('scoring');
  const [systemMessage, setSystemMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [actionLoading, setActionLoading] = useState<boolean>(false);

  // Fetch status and dynamic collections
  const loadDashboardData = async () => {
    try {
      const statusRes = await fetch('/api/status');
      if (statusRes.ok) {
        setStatus(await statusRes.json());
      }

      const queueRes = await fetch('/api/queue');
      if (queueRes.ok) {
        setQueue(await queueRes.json());
      }

      const productsRes = await fetch('/api/products');
      if (productsRes.ok) {
        setProducts(await productsRes.json());
      }

      const logsRes = await fetch(`/api/logs?limit=80`);
      if (logsRes.ok) {
        setLogs(await logsRes.json());
      }
    } catch (err) {
      console.error('Failed to poll server APIs:', err);
    }
  };

  // Load all specific configurations
  const loadConfigurations = async () => {
    try {
      const appRes = await fetch('/api/config/app');
      if (appRes.ok) setAppConfig(await appRes.json());

      const scoringRes = await fetch('/api/config/scoring');
      if (scoringRes.ok) setScoringConfig(await scoringRes.json());

      const schedRes = await fetch('/api/config/scheduler');
      if (schedRes.ok) setSchedulerConfig(await schedRes.json());

      const redditRes = await fetch('/api/config/reddit');
      if (redditRes.ok) setRedditConfig(await redditRes.json());

      const catsRes = await fetch('/api/config/categories');
      if (catsRes.ok) setCategories(await catsRes.json());
    } catch (err) {
      console.error('Failed loading server configurations:', err);
    }
  };

  useEffect(() => {
    loadDashboardData();
    loadConfigurations();

    // Setup periodic polling for responsive dashboard feel
    const poll = setInterval(loadDashboardData, 4000);
    return () => clearInterval(poll);
  }, []);

  // Update notification helpers
  const showMessage = (type: 'success' | 'error', text: string) => {
    setSystemMessage({ type, text });
    setTimeout(() => setSystemMessage(null), 6000);
  };

  // Configuration persistence handlers
  const saveConfiguration = async (type: string, payload: any) => {
    setActionLoading(true);
    try {
      const res = await fetch(`/api/config/${type}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (res.ok) {
        showMessage('success', `Saved configuration ${type}.json successfully!`);
        loadConfigurations();
        loadDashboardData();
      } else {
        const err = await res.json();
        showMessage('error', `Failed to save configuration: ${err.error}`);
      }
    } catch (err) {
      showMessage('error', `Network error saving configuration: ${(err as Error).message}`);
    } finally {
      setActionLoading(false);
    }
  };

  // Interactive triggers
  const triggerManualGlobalScan = async () => {
    setActionLoading(true);
    try {
      const res = await fetch('/api/trigger-scan', { method: 'POST' });
      if (res.ok) {
        showMessage('success', 'Pipeline scan started in the background. Generating report shortly!');
        loadDashboardData();
      } else {
        showMessage('error', 'Failed to start automated category scanning.');
      }
    } catch (err) {
      showMessage('error', (err as Error).message);
    } finally {
      setActionLoading(false);
    }
  };

  const publishQueuedItem = async (productId: string) => {
    setActionLoading(true);
    try {
      const res = await fetch(`/api/queue/publish/${productId}`, { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        showMessage('success', `Deal posted successfully! Target Link: ${data.url}`);
        loadDashboardData();
      } else {
        showMessage('error', `Reddit submission failed: ${data.error}`);
      }
    } catch (err) {
      showMessage('error', (err as Error).message);
    } finally {
      setActionLoading(false);
    }
  };

  const markAsManuallyPublished = async (productId: string, title: string) => {
    setActionLoading(true);
    try {
      const res = await fetch(`/api/queue/mark-published/${productId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title }),
      });
      if (res.ok) {
        showMessage('success', 'Deal marked as manually published successfully!');
        loadDashboardData();
      } else {
        const data = await res.json();
        showMessage('error', `Failed to mark as manually published: ${data.error}`);
      }
    } catch (err) {
      showMessage('error', (err as Error).message);
    } finally {
      setActionLoading(false);
    }
  };

  const copyToClipboard = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedType(prev => ({ ...prev, [key]: true }));
    setTimeout(() => {
      setCopiedType(prev => ({ ...prev, [key]: false }));
    }, 2000);
  };

  const clearActiveQueue = async () => {
    if (!confirm('Are you sure you want to clear the publishing deal queue? This will release items back to idle status.')) return;
    setActionLoading(true);
    try {
      const res = await fetch('/api/queue/clear', { method: 'POST' });
      if (res.ok) {
        showMessage('success', 'Deal publication queue successfully cleared!');
        loadDashboardData();
      }
    } catch (err) {
      showMessage('error', (err as Error).message);
    } finally {
      setActionLoading(false);
    }
  };

  const resetAllDbData = async () => {
    if (!confirm('WARNING: This will completely erase all products, history, and posted records from the SQLite emulation database. Proceed?')) return;
    setActionLoading(true);
    try {
      const res = await fetch('/api/database/reset', { method: 'POST' });
      if (res.ok) {
        showMessage('success', 'Database cleared successfully!');
        loadDashboardData();
      }
    } catch (err) {
      showMessage('error', (err as Error).message);
    } finally {
      setActionLoading(false);
    }
  };

  const clearLiveLogs = async () => {
    try {
      await fetch('/api/logs/clear', { method: 'POST' });
      loadDashboardData();
    } catch (err) {
      console.error(err);
    }
  };

  // Filter logs for stream display
  const filteredLogs = logs.filter((l) => {
    if (selectedLogCategory === 'all') return true;
    if (selectedLogCategory === 'errors') return l.category === 'errors';
    return l.category === selectedLogCategory;
  });

  return (
    <div id="dealpilot-root" className="min-h-screen bg-[#070809] text-slate-100 font-sans p-6 md:p-8 selection:bg-blue-600 selection:text-white">
      <div className="max-w-7xl mx-auto flex flex-col gap-6">
        
        {/* Banner Alert Toast */}
        {systemMessage && (
          <div
            id="system-toast"
            className={`fixed top-6 right-6 z-50 flex items-center gap-3 px-5 py-4 rounded-xl shadow-2xl border transition-all duration-300 animate-slide-in ${
              systemMessage.type === 'success'
                ? 'bg-emerald-950/90 border-emerald-500 text-emerald-200'
                : 'bg-red-950/90 border-red-500 text-red-200'
            }`}
          >
            {systemMessage.type === 'success' ? (
              <CheckCircle className="w-5 h-5 text-emerald-400" />
            ) : (
              <AlertTriangle className="w-5 h-5 text-red-400" />
            )}
            <span className="text-sm font-medium">{systemMessage.text}</span>
          </div>
        )}

        {/* Dashboard Header Panel */}
        <header id="dashboard-header" className="flex flex-col md:flex-row justify-between items-start md:items-center px-2 py-4 border-b border-slate-800/40 gap-4">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 bg-blue-600 rounded-xl flex items-center justify-center shadow-[0_0_24px_rgba(59,130,246,0.45)]">
              <Activity className="w-7 h-7 text-white animate-pulse" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-2xl font-black text-white tracking-tight">DealPilot</h1>
                <span className="bg-blue-500/10 text-blue-400 text-xs font-bold px-2 py-0.5 rounded-full border border-blue-500/20">v1.0</span>
              </div>
              <p className="text-xs text-slate-500 font-medium">Production Automation Pipeline • Powered by Playwright & SQLite</p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 md:gap-4 text-xs font-semibold">
            {/* App Mode Status Indicator */}
            <div className="flex items-center gap-2 bg-[#111214] border border-slate-800 px-3.5 py-2 rounded-lg">
              <span className={`w-2.5 h-2.5 rounded-full ${status?.appMode === 'automatic' ? 'bg-green-500 shadow-[0_0_10px_#22c55e]' : status?.appMode === 'manual' ? 'bg-amber-500 shadow-[0_0_10px_#f59e0b]' : 'bg-slate-500'}`}></span>
              <span className="text-slate-300 capitalize">{status?.appMode || 'Dry Run'} Mode</span>
            </div>

            {/* Subreddit Indicator */}
            <div className="bg-[#111214] border border-slate-800 px-3.5 py-2 rounded-lg text-slate-400 flex items-center gap-1.5">
              <span className="text-slate-500 font-bold">r/</span>
              <span>{redditConfig.subreddit || 'MyntraDeals'}</span>
            </div>

            {/* Scheduled Sweeper Active Indicator */}
            <div className="bg-[#111214] border border-slate-800 px-3.5 py-2 rounded-lg text-slate-400 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-slate-500" />
              <span>Interval: {schedulerConfig.scanIntervalMinutes || 60}m</span>
            </div>
          </div>
        </header>

        {/* BENTO GRID MAIN SECTION */}
        <main className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-12 gap-5">
          
          {/* CARD 1: Active Deal Queue (Large Span) */}
          <section id="bento-deal-queue" className="bg-[#111214] border border-[#1f2125] rounded-2xl p-5 lg:col-span-8 lg:row-span-2 flex flex-col justify-between gap-4">
            <div>
              <div className="flex justify-between items-center mb-2 border-b border-slate-800/50 pb-3">
                <div className="flex items-center gap-2">
                  <span className="text-[0.7rem] uppercase tracking-wider text-slate-500 font-bold font-mono">Active Deal Queue</span>
                  <span className="bg-blue-500/10 text-blue-400 text-[10px] font-bold px-2 py-0.5 rounded-full">{queue.filter(q => q.status === 'pending').length} Pending</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={clearActiveQueue}
                    disabled={actionLoading || queue.length === 0}
                    className="text-xs text-slate-400 hover:text-red-400 bg-slate-800/40 hover:bg-red-500/10 border border-slate-800 hover:border-red-500/20 px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-all duration-200 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    title="Clear publication queue"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Clear Queue</span>
                  </button>
                </div>
              </div>

              {/* Queue List */}
              <div className="flex flex-col gap-3 max-h-[460px] overflow-y-auto pr-1">
                {queue.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-16 text-center bg-slate-900/30 rounded-xl border border-dashed border-slate-800/60 p-6">
                    <Database className="w-10 h-10 text-slate-700 mb-3" />
                    <p className="text-sm font-semibold text-slate-400">Deal Queue is currently empty</p>
                    <p className="text-xs text-slate-600 mt-1">Initiate a Category Sweep to crawl Myntra and populate hot deals.</p>
                  </div>
                ) : (
                  queue.map((item, idx) => {
                    const prod = item.product;
                    if (!prod) return null;
                    const isExpanded = expandedItemId === prod.productId;
                    return (
                      <div key={idx} className="flex flex-col gap-2">
                        <div
                          id={`queue-item-${prod.productId}`}
                          className="bg-[#17181c] p-3.5 rounded-xl border border-slate-800/80 hover:border-slate-700/80 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 transition-all duration-200"
                        >
                          <div className="flex items-center gap-3.5">
                            <img src={prod.imageUrl} className="w-14 h-14 bg-slate-800 object-cover rounded-lg border border-slate-800 shadow-inner flex-shrink-0" alt="product" />
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="text-sm font-bold text-white leading-snug hover:text-blue-400 transition-colors">
                                  <a href={prod.affiliateUrl || prod.canonicalUrl} target="_blank" rel="noreferrer" className="flex items-center gap-1">
                                    {prod.brand} {prod.name}
                                    <ExternalLink className="w-3 h-3 text-slate-500" />
                                  </a>
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] text-slate-400 mt-1 font-medium font-mono uppercase">
                                <span className="text-blue-400 font-bold">{prod.category}</span>
                                <span className="text-slate-600">•</span>
                                <span>ID: {prod.productId}</span>
                                <span className="text-slate-600">•</span>
                                <span className="text-amber-500 font-semibold">{prod.availability.replace('_', ' ')}</span>
                              </div>
                            </div>
                          </div>

                          <div className="flex sm:flex-col justify-between sm:justify-center items-center sm:items-end w-full sm:w-auto gap-3 border-t sm:border-t-0 border-slate-800/50 pt-2.5 sm:pt-0">
                            <div className="text-right flex items-center sm:flex-col gap-2 sm:gap-0.5">
                              <span className={`text-sm font-extrabold px-2 py-0.5 rounded ${prod.dealScore >= 75 ? 'bg-emerald-500/15 text-emerald-400' : prod.dealScore >= 50 ? 'bg-indigo-500/15 text-indigo-400' : 'bg-slate-500/10 text-slate-400'}`}>
                                Score {prod.dealScore}
                              </span>
                              <div className="text-xs text-slate-400 font-mono mt-0.5">
                                ₹{prod.price} <span className="line-through text-slate-600 text-[10px]">₹{prod.mrp}</span> <span className="text-green-500 font-bold">{prod.discount}% OFF</span>
                              </div>
                            </div>

                            <div className="flex items-center gap-2">
                              {item.status !== 'published' && item.status !== 'failed' && (
                                <button
                                  onClick={() => setExpandedItemId(isExpanded ? null : prod.productId)}
                                  className="bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-bold text-xs px-3 py-1.5 rounded-lg transition-all duration-200 cursor-pointer flex items-center gap-1"
                                  title="View Reddit post title/body for manual posting"
                                >
                                  {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                                  <span>Manual Post</span>
                                </button>
                              )}

                              {item.status === 'published' ? (
                                <span className="bg-emerald-500/10 text-emerald-400 text-[10px] font-bold px-2.5 py-1.5 rounded-lg border border-emerald-500/20 flex items-center gap-1 font-mono">
                                  <CheckCircle className="w-3 h-3" />
                                  PUBLISHED
                                </span>
                              ) : item.status === 'failed' ? (
                                <span className="bg-red-500/10 text-red-400 text-[10px] font-bold px-2.5 py-1.5 rounded-lg border border-red-500/20 flex items-center gap-1 font-mono" title={item.error}>
                                  <AlertTriangle className="w-3 h-3" />
                                  FAILED
                                </span>
                              ) : (
                                <button
                                  onClick={() => publishQueuedItem(prod.productId)}
                                  disabled={actionLoading}
                                  className="bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs px-3.5 py-1.5 rounded-lg shadow-lg shadow-blue-600/10 hover:shadow-blue-600/20 transition-all duration-200 cursor-pointer disabled:opacity-50"
                                >
                                  Publish Now
                                </button>
                              )}
                            </div>
                          </div>
                        </div>

                        {/* Expandable Manual Customizer details */}
                        {isExpanded && (
                          <div className="bg-[#141519] border border-slate-800/80 rounded-xl p-4 flex flex-col gap-3.5 text-slate-300">
                            <div className="flex flex-col gap-1.5">
                              <div className="flex justify-between items-center">
                                <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider font-mono">Reddit Post Title</label>
                                <span className="text-[10px] text-slate-500">{item.renderedTitle?.length || 0} / 300 chars</span>
                              </div>
                              <div className="flex gap-2">
                                <input
                                  type="text"
                                  readOnly
                                  value={item.renderedTitle || ''}
                                  className="bg-[#1a1b20] border border-slate-800 rounded-lg px-3 py-2 text-sm w-full font-mono text-white select-all focus:outline-none focus:border-slate-700"
                                />
                                <button
                                  onClick={() => copyToClipboard(item.renderedTitle || '', `${prod.productId}-title`)}
                                  className="bg-blue-600/10 hover:bg-blue-600/20 text-blue-400 hover:text-blue-300 border border-blue-500/20 px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all shrink-0 cursor-pointer"
                                >
                                  {copiedType[`${prod.productId}-title`] ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                                  <span>{copiedType[`${prod.productId}-title`] ? 'Copied' : 'Copy'}</span>
                                </button>
                              </div>
                            </div>

                            <div className="flex flex-col gap-1.5">
                              <label className="text-xs font-semibold text-slate-400 uppercase tracking-wider font-mono">Reddit Post Body</label>
                              <div className="flex gap-2 items-start">
                                <textarea
                                  readOnly
                                  rows={4}
                                  value={item.renderedBody || ''}
                                  className="bg-[#1a1b20] border border-slate-800 rounded-lg px-3 py-2 text-xs w-full font-mono text-white select-all resize-none focus:outline-none focus:border-slate-700"
                                />
                                <button
                                  onClick={() => copyToClipboard(item.renderedBody || '', `${prod.productId}-body`)}
                                  className="bg-blue-600/10 hover:bg-blue-600/20 text-blue-400 hover:text-blue-300 border border-blue-500/20 px-3.5 py-2 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all shrink-0 cursor-pointer"
                                >
                                  {copiedType[`${prod.productId}-body`] ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                                  <span>{copiedType[`${prod.productId}-body`] ? 'Copied' : 'Copy'}</span>
                                </button>
                              </div>
                            </div>

                            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center border-t border-slate-800/50 pt-3 gap-3">
                              <p className="text-[11px] text-slate-500 max-w-md">
                                Copy the details above to manually publish this post to your subreddit, then click the button on the right to mark it as published.
                              </p>
                              <button
                                onClick={() => markAsManuallyPublished(prod.productId, item.renderedTitle || '')}
                                disabled={actionLoading}
                                className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs px-3.5 py-2 rounded-lg transition-all duration-200 cursor-pointer disabled:opacity-50 select-none shrink-0"
                              >
                                Mark as Manually Published
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Quick Actions Footer inside card */}
            <div className="border-t border-slate-800/40 pt-4 flex flex-col sm:flex-row justify-between items-center gap-3">
              <span className="text-xs text-slate-500 font-medium">Auto-publishing handles deals based on historical lowest price thresholds.</span>
              <a
                href={`/output/reports/report_${new Date().toISOString().split('T')[0]}.html`}
                target="_blank"
                rel="noreferrer"
                className="text-xs text-blue-400 hover:text-blue-300 font-bold flex items-center gap-1 bg-blue-500/15 border border-blue-500/25 hover:border-blue-500/40 px-3.5 py-2 rounded-xl transition-all duration-200"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>View Daily HTML Audit Report</span>
              </a>
            </div>
          </section>

          {/* CARD 2: System Health Status (Grid Span 4) */}
          <section id="bento-system-health" className="bg-[#111214] border border-[#1f2125] rounded-2xl p-5 lg:col-span-4 flex flex-col justify-between gap-4">
            <div>
              <span className="text-[0.7rem] uppercase tracking-wider text-slate-500 font-bold font-mono block mb-2">Integrity Health Status</span>
              <div className="flex flex-col gap-3 mt-1.5">
                <div className="flex justify-between items-center bg-[#17181c] p-2.5 rounded-xl border border-slate-800/60">
                  <span className="text-xs text-slate-400 font-medium flex items-center gap-2">
                    <Database className="w-3.5 h-3.5 text-blue-400" />
                    SQLite DB Persistence
                  </span>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${status?.health.database ? 'bg-green-500/10 text-green-400 border border-green-500/20' : 'bg-red-500/10 text-red-400 border border-red-500/20'}`}>
                    {status?.health.database ? 'ACTIVE' : 'FAILED'}
                  </span>
                </div>
                
                <div className="flex justify-between items-center bg-[#17181c] p-2.5 rounded-xl border border-slate-800/60">
                  <span className="text-xs text-slate-400 font-medium flex items-center gap-2">
                    <Terminal className="w-3.5 h-3.5 text-indigo-400" />
                    Myntra Scraper Selectors
                  </span>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${status?.health.scrapers ? 'bg-green-500/10 text-green-400 border border-green-500/20' : 'bg-red-500/10 text-red-400 border border-red-500/20'}`}>
                    {status?.health.scrapers ? 'STABLE' : 'WARN'}
                  </span>
                </div>

                <div className="flex justify-between items-center bg-[#17181c] p-2.5 rounded-xl border border-slate-800/60">
                  <span className="text-xs text-slate-400 font-medium flex items-center gap-2">
                    <Shield className="w-3.5 h-3.5 text-teal-400" />
                    Affiliate Tag Linker
                  </span>
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-green-500/10 text-green-400 border border-green-500/20">
                    ACTIVE
                  </span>
                </div>

                <div className="flex justify-between items-center bg-[#17181c] p-2.5 rounded-xl border border-slate-800/60">
                  <span className="text-xs text-slate-400 font-medium flex items-center gap-2">
                    <Activity className="w-3.5 h-3.5 text-amber-400" />
                    Reddit Authorization
                  </span>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${status?.health.redditCreds === 'configured' ? 'bg-green-500/10 text-green-400 border border-green-500/20' : 'bg-amber-500/10 text-amber-400 border border-amber-500/20'}`}>
                    {status?.health.redditCreds === 'configured' ? 'OAUTH LIVE' : 'SANDBOXED'}
                  </span>
                </div>

                <div className="flex justify-between items-center bg-[#17181c] p-2.5 rounded-xl border border-slate-800/60">
                  <span className="text-xs text-slate-400 font-medium flex items-center gap-2">
                    <Settings className="w-3.5 h-3.5 text-slate-400" />
                    Internet Handshake
                  </span>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${status?.health.internet ? 'bg-green-500/10 text-green-400 border border-green-500/20' : 'bg-red-500/10 text-red-400 border border-red-500/20'}`}>
                    {status?.health.internet ? 'CONNECTED' : 'DISCONNECTED'}
                  </span>
                </div>
              </div>
            </div>

            {status?.health.errors && status.health.errors.length > 0 && (
              <div className="bg-red-950/20 border border-red-900/40 rounded-xl p-3 text-[11px] text-red-400">
                <span className="font-extrabold uppercase tracking-wide block mb-1">Pre-flight System Alerts</span>
                <p className="font-medium leading-relaxed">{status.health.errors[0]}</p>
              </div>
            )}
          </section>

          {/* CARD 3: Scraper Settings (Grid Span 4) */}
          <section id="bento-scraper-config" className="bg-[#111214] border border-[#1f2125] rounded-2xl p-5 lg:col-span-4 flex flex-col justify-between gap-4">
            <div>
              <span className="text-[0.7rem] uppercase tracking-wider text-slate-500 font-bold font-mono block mb-2">Scraper Config Overview</span>
              <div className="bg-[#0c0d0f] rounded-xl p-3 font-mono text-[10px] text-blue-400 border border-slate-900 flex flex-col gap-2.5 h-[160px] overflow-y-auto">
                <div>
                  <span className="text-slate-500"># categories enabled:</span>
                  <div className="pl-3 mt-1 text-slate-300 flex flex-col gap-0.5">
                    {categories.filter((c) => c.enabled).map((c) => (
                      <span key={c.id}>• {c.name} (Priority {c.priority})</span>
                    ))}
                  </div>
                </div>
                <div>
                  <span className="text-slate-500">scraper.json parameters:</span>
                  <div className="pl-3 text-slate-300 mt-0.5">
                    <div>maxPages: {schedulerConfig.maxPages || 3}</div>
                    <div>headless: {String(schedulerConfig.headless ?? true)}</div>
                    <div>retryLimit: 3</div>
                  </div>
                </div>
              </div>
            </div>

            <div className="text-[10px] text-slate-500 font-semibold leading-relaxed border-t border-slate-800/40 pt-3">
              Selectors auto-adapt. In case of CDN blocks, pipeline activates deep Gemini crawling parsing fallback gracefully.
            </div>
          </section>

          {/* CARD 4: Live System Console Log Stream (Grid Span 8) */}
          <section id="bento-live-console" className="bg-[#111214] border border-[#1f2125] rounded-2xl p-5 lg:col-span-8 flex flex-col justify-between gap-4">
            <div className="flex flex-col gap-3 h-full">
              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2 border-b border-slate-800/50 pb-3">
                <div className="flex items-center gap-2">
                  <span className="text-[0.7rem] uppercase tracking-wider text-slate-500 font-bold font-mono">System Console logs</span>
                  <span className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse"></span>
                </div>

                {/* Filter controls */}
                <div className="flex items-center gap-1.5 flex-wrap">
                  {['all', 'scheduler', 'scraper', 'reddit', 'errors'].map((cat) => (
                    <button
                      key={cat}
                      onClick={() => setSelectedLogCategory(cat)}
                      className={`text-[10px] font-bold px-2 py-1 rounded transition-colors uppercase font-mono cursor-pointer ${
                        selectedLogCategory === cat
                          ? 'bg-blue-600 text-white'
                          : 'bg-slate-800/50 text-slate-400 hover:text-white'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                  <button onClick={clearLiveLogs} className="text-[10px] font-bold px-2 py-1 rounded bg-slate-900/60 text-slate-500 hover:text-red-400 cursor-pointer ml-1">
                    Clear
                  </button>
                </div>
              </div>

              {/* Console display */}
              <div className="bg-black/60 rounded-xl p-3.5 font-mono text-[11px] leading-relaxed text-slate-300 h-[220px] overflow-y-auto flex flex-col gap-1.5 border border-slate-950/80">
                {filteredLogs.length === 0 ? (
                  <div className="text-slate-600 text-center py-12">No active console log trace generated yet. Logs refresh dynamically.</div>
                ) : (
                  filteredLogs.map((l, idx) => {
                    let badgeColor = 'text-blue-400';
                    if (l.category === 'errors') badgeColor = 'text-red-500 font-bold';
                    if (l.category === 'reddit') badgeColor = 'text-indigo-400';
                    if (l.category === 'scraper') badgeColor = 'text-teal-400';
                    return (
                      <div key={idx} className="flex items-start gap-2.5 hover:bg-slate-900/40 p-0.5 rounded transition-colors">
                        <span className="text-slate-600 font-medium select-none">
                          {new Date(l.timestamp).toLocaleTimeString()}
                        </span>
                        <span className={`font-extrabold select-none ${badgeColor}`}>[{l.category.toUpperCase()}]</span>
                        <span className="text-slate-300 break-all">{l.message}</span>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </section>

          {/* CARD 5: Action Center & Performance (Grid Span 4) */}
          <section id="bento-action-center" className="bg-[#111214] border border-[#1f2125] rounded-2xl p-5 lg:col-span-4 flex flex-col justify-between gap-4">
            <div>
              <span className="text-[0.7rem] uppercase tracking-wider text-slate-500 font-bold font-mono block mb-2">Framework Controls</span>
              <div className="grid grid-cols-2 gap-3 mb-4 mt-2">
                <div className="bg-[#17181c] p-3 rounded-xl border border-slate-800/40">
                  <div className="text-[10px] text-slate-500 font-bold uppercase tracking-wider">Historical Db</div>
                  <div className="text-xl font-extrabold text-white mt-1">{status?.stats.totalScanned || 0}</div>
                  <span className="text-[9px] text-slate-500 block font-medium">Scanned items</span>
                </div>
                <div className="bg-[#17181c] p-3 rounded-xl border border-slate-800/40">
                  <div className="text-[10px] text-slate-500 font-bold uppercase tracking-wider text-green-400">Published</div>
                  <div className="text-xl font-extrabold text-green-400 mt-1">{status?.stats.totalPosted || 0}</div>
                  <span className="text-[9px] text-slate-500 block font-medium">Reddit post logs</span>
                </div>
              </div>

              {/* Action buttons */}
              <div className="flex flex-col gap-2.5">
                <button
                  onClick={triggerManualGlobalScan}
                  disabled={actionLoading}
                  className="w-full bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white font-bold text-xs py-3 rounded-xl shadow-lg shadow-blue-600/10 flex items-center justify-center gap-2 transition-all duration-200 cursor-pointer"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>Crawl & Sweep Categories</span>
                </button>

                <button
                  onClick={resetAllDbData}
                  disabled={actionLoading}
                  className="w-full bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-slate-300 font-bold text-xs py-2.5 rounded-xl border border-slate-800 hover:border-slate-700 flex items-center justify-center gap-2 transition-all duration-200 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset SQLite Database</span>
                </button>
              </div>
            </div>

            <div className="text-[10px] text-slate-500 font-semibold leading-normal">
              Continuous scan sweeps run as standard cron nodes in background. Standard operations require zero coding adjustments.
            </div>
          </section>

          {/* CARD 6: Interactive Configurations Manager (Span Full-width) */}
          <section id="bento-configurations" className="bg-[#111214] border border-[#1f2125] rounded-2xl p-5 lg:col-span-12 flex flex-col gap-4">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-3 border-b border-slate-800/50 pb-3">
              <div className="flex items-center gap-2">
                <Sliders className="w-4 h-4 text-blue-500" />
                <span className="text-[0.7rem] uppercase tracking-wider text-slate-500 font-bold font-mono">Operations & Parameters Manager</span>
              </div>

              {/* Tab Toggles */}
              <div className="flex items-center gap-1 bg-[#17181c] p-1 rounded-lg border border-slate-800/60 flex-wrap">
                {[
                  { id: 'scoring', label: 'Scoring Rules', icon: Sliders },
                  { id: 'app', label: 'App Rules', icon: Settings },
                  { id: 'scheduler', label: 'Scheduler', icon: Clock },
                  { id: 'reddit', label: 'Reddit Templates', icon: Tag },
                  { id: 'categories', label: 'Myntra Categories', icon: ListFilter },
                ].map((t) => (
                  <button
                    key={t.id}
                    onClick={() => setActiveConfigTab(t.id as any)}
                    className={`text-[10px] font-bold px-3 py-1.5 rounded-md flex items-center gap-1.5 transition-all duration-150 cursor-pointer ${
                      activeConfigTab === t.id
                        ? 'bg-blue-600 text-white shadow-md shadow-blue-600/10'
                        : 'text-slate-400 hover:text-white hover:bg-slate-800/40'
                    }`}
                  >
                    <t.icon className="w-3.5 h-3.5" />
                    <span>{t.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Config Panels */}
            <div className="p-4 bg-[#17181c] rounded-xl border border-slate-800/60 min-h-[220px]">
              
              {/* SCORING RULES TAB */}
              {activeConfigTab === 'scoring' && scoringConfig.weights && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6 text-sm">
                  <div className="flex flex-col gap-4">
                    <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest font-mono mb-1">Scoring Component Weights</h3>
                    
                    <div className="flex flex-col gap-1.5">
                      <div className="flex justify-between text-xs font-bold text-slate-300">
                        <span>Discount Weight multiplier</span>
                        <span className="text-blue-400 font-mono">{scoringConfig.weights.discount}</span>
                      </div>
                      <input
                        type="range"
                        min="0.1"
                        max="3.0"
                        step="0.1"
                        value={scoringConfig.weights.discount}
                        onChange={(e) => setScoringConfig({ ...scoringConfig, weights: { ...scoringConfig.weights, discount: parseFloat(e.target.value) } })}
                        className="w-full accent-blue-500 bg-slate-850 h-1.5 rounded-lg cursor-pointer"
                      />
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <div className="flex justify-between text-xs font-bold text-slate-300">
                        <span>Rating Weight multiplier</span>
                        <span className="text-blue-400 font-mono">{scoringConfig.weights.rating}</span>
                      </div>
                      <input
                        type="range"
                        min="1"
                        max="10"
                        step="0.5"
                        value={scoringConfig.weights.rating}
                        onChange={(e) => setScoringConfig({ ...scoringConfig, weights: { ...scoringConfig.weights, rating: parseFloat(e.target.value) } })}
                        className="w-full accent-blue-500 bg-slate-850 h-1.5 rounded-lg cursor-pointer"
                      />
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <div className="flex justify-between text-xs font-bold text-slate-300">
                        <span>Review Count Weight multiplier</span>
                        <span className="text-blue-400 font-mono">{scoringConfig.weights.reviews}</span>
                      </div>
                      <input
                        type="range"
                        min="0.01"
                        max="0.5"
                        step="0.01"
                        value={scoringConfig.weights.reviews}
                        onChange={(e) => setScoringConfig({ ...scoringConfig, weights: { ...scoringConfig.weights, reviews: parseFloat(e.target.value) } })}
                        className="w-full accent-blue-500 bg-slate-850 h-1.5 rounded-lg cursor-pointer"
                      />
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <div className="flex justify-between text-xs font-bold text-slate-300">
                        <span>Lowest Historical Price Bonus Points</span>
                        <span className="text-blue-400 font-mono">+{scoringConfig.weights.historicalPrice} pts</span>
                      </div>
                      <input
                        type="number"
                        value={scoringConfig.weights.historicalPrice}
                        onChange={(e) => setScoringConfig({ ...scoringConfig, weights: { ...scoringConfig.weights, historicalPrice: parseInt(e.target.value, 10) } })}
                        className="bg-slate-900 border border-slate-800 rounded px-2.5 py-1 text-xs text-white w-24"
                      />
                    </div>
                  </div>

                  <div className="flex flex-col gap-4 border-t md:border-t-0 md:border-l border-slate-800/60 md:pl-6 pt-4 md:pt-0">
                    <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest font-mono mb-1">Configurable Hard Filters</h3>
                    
                    <div className="grid grid-cols-2 gap-4">
                      <div className="flex flex-col gap-1.5">
                        <label className="text-xs text-slate-400">Minimum Rating Star</label>
                        <input
                          type="number"
                          step="0.1"
                          min="1"
                          max="5"
                          value={scoringConfig.hardFilters.minRating}
                          onChange={(e) => setScoringConfig({ ...scoringConfig, hardFilters: { ...scoringConfig.hardFilters, minRating: parseFloat(e.target.value) } })}
                          className="bg-slate-900 border border-slate-800 rounded px-3 py-1.5 text-xs text-white"
                        />
                      </div>

                      <div className="flex flex-col gap-1.5">
                        <label className="text-xs text-slate-400">Minimum Review Count</label>
                        <input
                          type="number"
                          value={scoringConfig.hardFilters.minReviews}
                          onChange={(e) => setScoringConfig({ ...scoringConfig, hardFilters: { ...scoringConfig.hardFilters, minReviews: parseInt(e.target.value, 10) } })}
                          className="bg-slate-900 border border-slate-800 rounded px-3 py-1.5 text-xs text-white"
                        />
                      </div>

                      <div className="flex flex-col gap-1.5">
                        <label className="text-xs text-slate-400">Min Discount Required (%)</label>
                        <input
                          type="number"
                          value={scoringConfig.hardFilters.minDiscount}
                          onChange={(e) => setScoringConfig({ ...scoringConfig, hardFilters: { ...scoringConfig.hardFilters, minDiscount: parseInt(e.target.value, 10) } })}
                          className="bg-slate-900 border border-slate-800 rounded px-3 py-1.5 text-xs text-white"
                        />
                      </div>

                      <div className="flex flex-col gap-1.5">
                        <label className="text-xs text-slate-400">Price Filters (Min INR)</label>
                        <input
                          type="number"
                          value={scoringConfig.hardFilters.minPrice}
                          onChange={(e) => setScoringConfig({ ...scoringConfig, hardFilters: { ...scoringConfig.hardFilters, minPrice: parseInt(e.target.value, 10) } })}
                          className="bg-slate-900 border border-slate-800 rounded px-3 py-1.5 text-xs text-white"
                        />
                      </div>
                    </div>

                    <button
                      onClick={() => saveConfiguration('scoring', scoringConfig)}
                      className="mt-auto ml-auto bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs px-5 py-2.5 rounded-xl flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Sliders className="w-3.5 h-3.5" />
                      <span>Save Scoring Parameters</span>
                    </button>
                  </div>
                </div>
              )}

              {/* APP MODE RULES TAB */}
              {activeConfigTab === 'app' && appConfig && (
                <div className="flex flex-col gap-4 text-sm max-w-lg">
                  <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest font-mono">Application Operation Parameters</h3>
                  
                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs text-slate-400">Operational Pipeline Mode</label>
                    <select
                      value={appConfig.mode}
                      onChange={(e) => setAppConfig({ ...appConfig, mode: e.target.value })}
                      className="bg-slate-900 border border-slate-800 rounded px-3 py-2 text-xs text-white font-medium"
                    >
                      <option value="dry_run">Dry Run (Scrape, score, queue, audit, simulated post)</option>
                      <option value="manual">Manual (Crawl deals into queue, await user manual publishing click)</option>
                      <option value="automatic">Automatic (Full hands-off crawls & postings to Reddit)</option>
                    </select>
                  </div>

                  <div className="flex flex-col gap-1.5 mt-1">
                    <label className="text-xs text-slate-400">Max Posts Published Per Day</label>
                    <input
                      type="number"
                      value={appConfig.maxPostsPerDay}
                      onChange={(e) => setAppConfig({ ...appConfig, maxPostsPerDay: parseInt(e.target.value, 10) })}
                      className="bg-slate-900 border border-slate-800 rounded px-3 py-1.5 text-xs text-white"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5 mt-1">
                    <label className="text-xs text-slate-400">Brand Cooldown (Hours between posting same brand)</label>
                    <input
                      type="number"
                      value={appConfig.cooldownHoursBetweenBrands}
                      onChange={(e) => setAppConfig({ ...appConfig, cooldownHoursBetweenBrands: parseInt(e.target.value, 10) })}
                      className="bg-slate-900 border border-slate-800 rounded px-3 py-1.5 text-xs text-white"
                    />
                  </div>

                  <div className="flex items-center gap-2 mt-2">
                    <input
                      type="checkbox"
                      id="autoRunScheduler"
                      checked={appConfig.autoRunScheduler}
                      onChange={(e) => setAppConfig({ ...appConfig, autoRunScheduler: e.target.checked })}
                      className="rounded bg-slate-900 border-slate-800 text-blue-600 focus:ring-0 w-4 h-4"
                    />
                    <label htmlFor="autoRunScheduler" className="text-xs text-slate-300 font-semibold cursor-pointer">
                      Enable Automated background loop sweep execution (Cron node active)
                    </label>
                  </div>

                  <button
                    onClick={() => saveConfiguration('app', appConfig)}
                    className="mt-4 bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs px-5 py-2.5 rounded-xl self-start flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <Settings className="w-3.5 h-3.5" />
                    <span>Save App Rules</span>
                  </button>
                </div>
              )}

              {/* SCHEDULER TAB */}
              {activeConfigTab === 'scheduler' && schedulerConfig && (
                <div className="flex flex-col gap-4 text-sm max-w-lg">
                  <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest font-mono">Scheduler Loop Configuration</h3>
                  
                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs text-slate-400">Scan Frequency Interval (Minutes)</label>
                    <input
                      type="number"
                      value={schedulerConfig.scanIntervalMinutes}
                      onChange={(e) => setSchedulerConfig({ ...schedulerConfig, scanIntervalMinutes: parseInt(e.target.value, 10) })}
                      className="bg-slate-900 border border-slate-800 rounded px-3 py-1.5 text-xs text-white"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-4 mt-1">
                    <div className="flex flex-col gap-1.5">
                      <label className="text-xs text-slate-400">Post Window Start Hour (24h format)</label>
                      <input
                        type="number"
                        min="0"
                        max="23"
                        value={schedulerConfig.postingWindowStartHour}
                        onChange={(e) => setSchedulerConfig({ ...schedulerConfig, postingWindowStartHour: parseInt(e.target.value, 10) })}
                        className="bg-slate-900 border border-slate-800 rounded px-3 py-1.5 text-xs text-white"
                      />
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <label className="text-xs text-slate-400">Post Window End Hour (24h format)</label>
                      <input
                        type="number"
                        min="0"
                        max="23"
                        value={schedulerConfig.postingWindowEndHour}
                        onChange={(e) => setSchedulerConfig({ ...schedulerConfig, postingWindowEndHour: parseInt(e.target.value, 10) })}
                        className="bg-slate-900 border border-slate-800 rounded px-3 py-1.5 text-xs text-white"
                      />
                    </div>
                  </div>

                  <div className="flex items-center gap-2 mt-2">
                    <input
                      type="checkbox"
                      id="randomizedPosting"
                      checked={schedulerConfig.randomizedPosting}
                      onChange={(e) => setSchedulerConfig({ ...schedulerConfig, randomizedPosting: e.target.checked })}
                      className="rounded bg-slate-900 border-slate-800 text-blue-600 focus:ring-0 w-4 h-4"
                    />
                    <label htmlFor="randomizedPosting" className="text-xs text-slate-300 font-semibold cursor-pointer">
                      Randomized dispatch delay (Avoids robotic posting fingerprints)
                    </label>
                  </div>

                  <button
                    onClick={() => saveConfiguration('scheduler', schedulerConfig)}
                    className="mt-4 bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs px-5 py-2.5 rounded-xl self-start flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <Clock className="w-3.5 h-3.5" />
                    <span>Save Scheduler Intervals</span>
                  </button>
                </div>
              )}

              {/* REDDIT TEMPLATES TAB */}
              {activeConfigTab === 'reddit' && redditConfig && (
                <div className="flex flex-col gap-4 text-sm">
                  <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest font-mono">Reddit Post Templates Configuration</h3>
                  
                  <div className="flex flex-col gap-1.5">
                    <label className="text-xs text-slate-400">Reddit Subreddit Community Name (No r/ prefix)</label>
                    <input
                      type="text"
                      value={redditConfig.subreddit}
                      onChange={(e) => setRedditConfig({ ...redditConfig, subreddit: e.target.value })}
                      className="bg-slate-900 border border-slate-800 rounded px-3 py-2 text-xs text-white font-medium"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5 mt-1">
                    <label className="text-xs text-slate-400">Post Title Template</label>
                    <input
                      type="text"
                      value={redditConfig.titleTemplate}
                      onChange={(e) => setRedditConfig({ ...redditConfig, titleTemplate: e.target.value })}
                      className="bg-slate-900 border border-slate-800 rounded px-3 py-2 text-xs text-white font-mono"
                    />
                  </div>

                  <div className="flex flex-col gap-1.5 mt-1">
                    <label className="text-xs text-slate-400 font-medium">Post Text Markdown Body Template</label>
                    <textarea
                      rows={5}
                      value={redditConfig.textTemplate}
                      onChange={(e) => setRedditConfig({ ...redditConfig, textTemplate: e.target.value })}
                      className="bg-slate-900 border border-slate-800 rounded px-3 py-2.5 text-xs text-white font-mono leading-relaxed"
                    ></textarea>
                  </div>

                  <span className="text-[10px] text-slate-500 font-medium">Available tags: {'{name}, {brand}, {category}, {price}, {mrp}, {discount}, {rating}, {reviews}, {affiliateUrl}'}</span>

                  <button
                    onClick={() => saveConfiguration('reddit', redditConfig)}
                    className="bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs px-5 py-2.5 rounded-xl self-start flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <Tag className="w-3.5 h-3.5" />
                    <span>Save Reddit Configurations</span>
                  </button>
                </div>
              )}

              {/* MYNTRA CATEGORIES TAB */}
              {activeConfigTab === 'categories' && categories && (
                <div className="flex flex-col gap-4 text-sm">
                  <h3 className="text-xs font-bold text-slate-400 uppercase tracking-widest font-mono">Target Myntra Category Channels</h3>
                  
                  <div className="flex flex-col gap-2.5 max-h-[250px] overflow-y-auto pr-1">
                    {categories.map((cat, idx) => (
                      <div key={cat.id} className="bg-slate-900 p-3 rounded-xl border border-slate-850 flex items-center justify-between gap-4">
                        <div className="flex items-center gap-3">
                          <input
                            type="checkbox"
                            checked={cat.enabled}
                            onChange={(e) => {
                              const updated = [...categories];
                              updated[idx].enabled = e.target.checked;
                              setCategories(updated);
                            }}
                            className="rounded bg-slate-950 border-slate-800 text-blue-600 focus:ring-0 w-4.5 h-4.5"
                          />
                          <div>
                            <span className="text-xs font-bold text-white block">{cat.name}</span>
                            <span className="text-[10px] text-slate-500 font-mono block leading-none mt-0.5">{cat.url}</span>
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          <label className="text-[10px] text-slate-500 font-bold uppercase font-mono">Priority Weight</label>
                          <input
                            type="number"
                            min="1"
                            max="20"
                            value={cat.priority}
                            onChange={(e) => {
                              const updated = [...categories];
                              updated[idx].priority = parseInt(e.target.value, 10);
                              setCategories(updated);
                            }}
                            className="w-14 bg-slate-950 border border-slate-800 rounded text-center text-xs px-1 py-1 text-white font-mono"
                          />
                        </div>
                      </div>
                    ))}
                  </div>

                  <button
                    onClick={() => saveConfiguration('categories', categories)}
                    className="bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs px-5 py-2.5 rounded-xl self-start flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <ListFilter className="w-3.5 h-3.5" />
                    <span>Save Categories Rules</span>
                  </button>
                </div>
              )}

            </div>
          </section>

        </main>

        <footer className="text-center text-slate-600 text-xs py-6 mt-6 border-t border-slate-800/40 font-medium">
          DealPilot Phase 1 MVP Pipeline Framework • Powered by Google AI Studio Build Node runtime
        </footer>
      </div>
    </div>
  );
}
