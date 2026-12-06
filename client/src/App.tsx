import { useEffect, useState, type ChangeEvent, type CSSProperties, type FormEvent, type ReactNode } from 'react'
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { motion } from 'framer-motion'
import {
  ArrowDownLeft, ArrowUpRight, Bell, ChevronRight, CircleDollarSign, CreditCard,
  Goal, Landmark, LayoutDashboard, LineChart, LogOut, Menu, ReceiptText, Repeat2,
  Settings as SettingsIcon, ShieldCheck, Sun, Target, UserRound, WalletCards, X,
} from 'lucide-react'
import { Area, AreaChart, Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'

const supportedCurrencies = ['NGN', 'USD', 'GBP', 'EUR'] as const
type Currency = typeof supportedCurrencies[number]
type User = {
  id: string
  name: string
  email: string
  preferredCurrency: Currency
  theme?: 'light' | 'dark'
  timezone?: string
  dateFormat?: string
  avatarDataUrl?: string | null
}
type RecordItem = Record<string, any>
type Theme = 'light' | 'dark'

function applyTheme(theme: Theme) {
  document.documentElement.dataset.theme = theme
  window.localStorage.setItem('finora-theme', theme)
}

async function api(path: string, options: RequestInit = {}) {
  const response = await fetch(`/api${path}`, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...options.headers },
    credentials: 'include',
  })
  if (!response.ok) {
    const body = await response.json().catch(() => ({ error: 'Request failed' }))
    throw new Error(body.error ?? 'Request failed')
  }
  return response.status === 204 ? null : response.json()
}

function getPreferredCurrency(): Currency {
  const saved = window.localStorage.getItem('finora-currency')
  return supportedCurrencies.find((currency) => currency === saved) ?? 'NGN'
}

const money = (value: number | string | null | undefined, currency: Currency = getPreferredCurrency()) =>
  new Intl.NumberFormat('en-NG', { style: 'currency', currency, maximumFractionDigits: 2 })
    .format(Number(value ?? 0))

function Logo() {
  return (
    <div className="logo">
      <span className="logo-mark"><CircleDollarSign size={20} /></span>
      <span>FINCREST</span>
    </div>
  )
}

function SavingsGoals() {
  const qc = useQueryClient(); const [show,setShow]=useState(false)
  const {data:goals}=useQuery<RecordItem[]>({queryKey:['goals'],queryFn:()=>api('/savings-goals')})
  const mutation=useMutation({mutationFn:(body:RecordItem)=>api('/savings-goals',{method:'POST',body:JSON.stringify(body)}),onSuccess:()=>{qc.invalidateQueries({queryKey:['goals']});setShow(false)}})
  function submit(e:FormEvent<HTMLFormElement>) { e.preventDefault(); const f=new FormData(e.currentTarget); mutation.mutate({name:f.get('name'),targetAmount:Number(f.get('targetAmount')),targetDate:f.get('targetDate')||undefined,description:f.get('description')}) }
  return <><PageHeader title="Savings goals" action="Create goal" onAction={()=>setShow(true)} /><div className="card-grid">{goals?.map((g)=>{const pct=Math.min(100,Number(g.currentAmount)/Number(g.targetAmount)*100);return <article className="goal-card" key={g.id}><div className="goal-ring" style={{'--progress':`${pct*3.6}deg`} as CSSProperties}><span>{Math.round(pct)}%</span></div><div><small>{g.status}</small><h3>{g.name}</h3><strong>{money(g.currentAmount)} <span>of {money(g.targetAmount)}</span></strong></div></article>})}{!goals?.length&&<div className="panel empty span-full"><Goal/><p>Create a savings goal and start contributing</p></div>}</div>{show&&<Modal title="Create savings goal" close={()=>setShow(false)}><form className="form-grid" onSubmit={submit}><label className="span-two">Goal name<input name="name" required/></label><label>Target amount<input name="targetAmount" type="number" step="0.01" required/></label><label>Target date<input name="targetDate" type="date"/></label><label className="span-two">Description<input name="description"/></label><button className="primary span-two" disabled={mutation.isPending}>Create goal</button></form></Modal>}</>
}

function Recurring() {
  const qc=useQueryClient(); const [show,setShow]=useState(false)
  const {data:items}=useQuery<RecordItem[]>({queryKey:['recurring'],queryFn:()=>api('/recurring')})
  const {data:accounts}=useQuery<RecordItem[]>({queryKey:['accounts'],queryFn:()=>api('/accounts')})
  const mutation=useMutation({mutationFn:(body:RecordItem)=>api('/recurring',{method:'POST',body:JSON.stringify(body)}),onSuccess:()=>{qc.invalidateQueries({queryKey:['recurring']});setShow(false)}})
  function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();const f=new FormData(e.currentTarget);mutation.mutate({accountId:f.get('accountId'),type:f.get('type'),description:f.get('description'),amount:Number(f.get('amount')),frequency:f.get('frequency'),nextRun:f.get('nextRun')})}
  return <><PageHeader title="Recurring transactions" action="Add recurrence" onAction={()=>setShow(true)} /><section className="panel"><div className="table-wrap"><table><thead><tr><th>Description</th><th>Type</th><th>Frequency</th><th>Next run</th><th>Status</th></tr></thead><tbody>{items?.map((i)=><tr key={i.id}><td><strong>{i.description}</strong></td><td>{i.type}</td><td>{i.frequency}</td><td>{new Date(i.nextRun).toLocaleDateString()}</td><td><span className="badge">{i.status}</span></td></tr>)}</tbody></table></div>{!items?.length&&<Empty label="No recurring transactions scheduled" />}</section>{show&&<Modal title="New recurring transaction" close={()=>setShow(false)}><form className="form-grid" onSubmit={submit}><label className="span-two">Description<input name="description" required/></label><label>Amount<input name="amount" type="number" step=".01" required/></label><label>Type<select name="type"><option>EXPENSE</option><option>INCOME</option></select></label><label>Account<select name="accountId" required>{accounts?.map((a)=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label><label>Frequency<select name="frequency"><option>DAILY</option><option>WEEKLY</option><option>MONTHLY</option><option>QUARTERLY</option><option>YEARLY</option></select></label><label className="span-two">Next run<input name="nextRun" type="date" required/></label><button className="primary span-two">Create recurrence</button></form></Modal>}</>
}

function Reports() {
  const {data:summary}=useQuery({queryKey:['summary'],queryFn:()=>api('/reports/summary')})
  const chart=[{name:'Income',value:Number(summary?.totalIncome??0)},{name:'Expenses',value:Number(summary?.totalExpenses??0)}]
  function exportCsv(){const rows=[['Metric','Amount'],['Total balance',summary?.totalBalance??0],['Total income',summary?.totalIncome??0],['Total expenses',summary?.totalExpenses??0],['Net cash flow',summary?.netCashFlow??0]];const csv=rows.map(r=>r.join(',')).join('\n');const url=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));const a=document.createElement('a');a.href=url;a.download='fincrest-summary.csv';a.click();URL.revokeObjectURL(url)}
  return <><PageHeader title="Reports & analytics" action="Export CSV" onAction={exportCsv}/><div className="dashboard-grid"><section className="panel"><div className="panel-head"><div><p>Period summary</p><h3>Income vs expenses</h3></div></div><ResponsiveContainer width="100%" height={300}><BarChart data={chart}><CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#26322f"/><XAxis dataKey="name" stroke="#7d8b87"/><YAxis stroke="#7d8b87"/><Tooltip/><Bar dataKey="value" fill="#10b981" radius={[8,8,0,0]}/></BarChart></ResponsiveContainer></section><section className="panel report-summary"><h3>Financial summary</h3><div><span>Total balance</span><strong>{money(summary?.totalBalance)}</strong></div><div><span>Income</span><strong className="positive">{money(summary?.totalIncome)}</strong></div><div><span>Expenses</span><strong className="negative">{money(summary?.totalExpenses)}</strong></div><div><span>Net cash flow</span><strong>{money(summary?.netCashFlow)}</strong></div></section></div></>
}

function Debts() {
  const qc=useQueryClient();const [show,setShow]=useState(false)
  const {data:debts}=useQuery<RecordItem[]>({queryKey:['debt'],queryFn:()=>api('/debt')})
  const mutation=useMutation({mutationFn:(body:RecordItem)=>api('/debt',{method:'POST',body:JSON.stringify(body)}),onSuccess:()=>{qc.invalidateQueries({queryKey:['debt']});setShow(false)}})
  function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();const f=new FormData(e.currentTarget);mutation.mutate({name:f.get('name'),creditor:f.get('creditor'),originalAmount:Number(f.get('originalAmount')),monthlyRepayment:Number(f.get('monthlyRepayment')),dueDate:f.get('dueDate')||undefined,notes:f.get('notes')})}
  return <><PageHeader title="Debts & liabilities" action="Add debt" onAction={()=>setShow(true)} /><div className="card-grid">{debts?.map((d)=>{const pct=(1-Number(d.outstandingBalance)/Number(d.originalAmount))*100;return <article className="debt-card" key={d.id}><div className="budget-top"><div><small>{d.creditor}</small><h3>{d.name}</h3></div><span className={`badge ${d.status==='PAID'?'income':''}`}>{d.status}</span></div><strong>{money(d.outstandingBalance)}</strong><div className="progress"><span style={{width:`${Math.max(0,pct)}%`}}/></div><div className="budget-meta"><span>{Math.round(pct)}% repaid</span><span>Due {d.dueDate?new Date(d.dueDate).toLocaleDateString():'—'}</span></div></article>})}{!debts?.length&&<div className="panel empty span-full"><CreditCard/><p>No debt or liabilities recorded</p></div>}</div>{show&&<Modal title="Add debt" close={()=>setShow(false)}><form className="form-grid" onSubmit={submit}><label>Loan name<input name="name" required/></label><label>Creditor<input name="creditor" required/></label><label>Original amount<input name="originalAmount" type="number" step=".01" required/></label><label>Monthly repayment<input name="monthlyRepayment" type="number" step=".01" required/></label><label>Due date<input name="dueDate" type="date"/></label><label>Notes<input name="notes"/></label><button className="primary span-two">Save debt</button></form></Modal>}</>
}

function Notifications() {
  const qc=useQueryClient()
  const {data}=useQuery<RecordItem[]>({queryKey:['notifications'],queryFn:()=>api('/notifications')})
  async function readAll(){await api('/notifications/read-all',{method:'POST'});qc.invalidateQueries({queryKey:['notifications']})}
  return <><PageHeader title="Notifications" /><div className="notification-actions"><button className="secondary" onClick={readAll}>Mark all as read</button></div><section className="panel notification-list">{data?.map((n)=><article className={n.read?'notification read':'notification'} key={n.id}><div className="account-icon"><Bell/></div><div><h3>{n.title}</h3><p>{n.message}</p><small>{new Date(n.createdAt).toLocaleString()}</small></div></article>)}{!data?.length&&<Empty label="You're all caught up" />}</section></>
}

function AppSettings() {
  const qc=useQueryClient()
  const {data:user}=useQuery<User>({queryKey:['me'],queryFn:()=>api('/auth/me')})
  const [theme, setFormTheme] = useState<Theme>('dark')
  useEffect(() => { if (user?.theme) setFormTheme(user.theme) }, [user?.theme])
  const mutation=useMutation({mutationFn:(body:RecordItem)=>api('/settings',{method:'PATCH',body:JSON.stringify(body)}),onSuccess:(settings: User)=>{if(settings.theme) applyTheme(settings.theme);qc.setQueryData(['me'],(current: User|undefined)=>current?{...current,...settings}:settings)}})
  function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();mutation.mutate({theme})}
  return <><PageHeader title="Application settings" /><section className="panel settings-panel"><div className="settings-intro"><h2>Appearance</h2><p>Choose the theme used across your FINCREST workspace.</p></div><form className="form-grid" onSubmit={submit}><label>Theme<select name="theme" value={theme} onChange={(event)=>setFormTheme(event.target.value as Theme)}><option value="dark">Dark</option><option value="light">Light</option></select></label>{mutation.isError&&<div className="error-banner span-two">{(mutation.error as Error).message}</div>}<div className="span-two"><button className="primary" disabled={mutation.isPending}>Save preferences</button>{mutation.isSuccess&&<span className="saved">Saved</span>}</div></form></section></>
}

function ProfilePage() {
  const queryClient = useQueryClient()
  const { data: user } = useQuery<User>({ queryKey: ['me'], queryFn: () => api('/auth/me') })
  const [profile, setProfile] = useState({ name: '', preferredCurrency: 'NGN', timezone: 'Africa/Lagos', dateFormat: 'DD/MM/YYYY' })
  const [avatarDataUrl, setAvatarDataUrl] = useState<string | null>(null)
  const [avatarError, setAvatarError] = useState('')

  useEffect(() => {
    if (!user) return
    setProfile({
      name: user.name,
      preferredCurrency: user.preferredCurrency,
      timezone: user.timezone ?? 'Africa/Lagos',
      dateFormat: user.dateFormat ?? 'DD/MM/YYYY',
    })
    setAvatarDataUrl(user.avatarDataUrl ?? null)
  }, [user])

  const mutation = useMutation({
    mutationFn: (body: RecordItem) => api('/settings', { method: 'PATCH', body: JSON.stringify(body) }),
    onSuccess: (updated: User) => {
      if (updated.preferredCurrency) window.localStorage.setItem('finora-currency', updated.preferredCurrency)
      queryClient.setQueryData(['me'], (current: User | undefined) => current ? { ...current, ...updated } : updated)
    },
  })

  async function selectAvatar(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget
    const file = input.files?.[0]
    input.value = ''
    if (!file) return

    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setAvatarError('Choose a JPEG, PNG, or WebP image.')
      return
    }
    if (file.size > 5 * 1024 * 1024) {
      setAvatarError('Choose an image that is 5 MB or smaller.')
      return
    }

    try {
      const bitmap = await createImageBitmap(file)
      let dataUrl: string
      try {
        const scale = Math.min(1, 512 / Math.max(bitmap.width, bitmap.height))
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.round(bitmap.width * scale))
        canvas.height = Math.max(1, Math.round(bitmap.height * scale))
        const context = canvas.getContext('2d')
        if (!context) throw new Error('Photo could not be processed. Please choose another image.')
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
        dataUrl = canvas.toDataURL('image/jpeg', 0.82)
      } finally {
        bitmap.close()
      }

      if (dataUrl.length > 350_000) {
        throw new Error('Photo is too large after compression. Please choose a smaller image.')
      }
      setAvatarDataUrl(dataUrl)
      setAvatarError('')
    } catch (error) {
      setAvatarError(error instanceof Error ? error.message : 'Photo could not be processed.')
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    mutation.mutate({ ...profile, avatarDataUrl })
  }

  return (
    <>
      <PageHeader title="My profile" />
      <div className="profile-layout">
        <section className="panel profile-card">
          <div className="profile-avatar">
            {avatarDataUrl
              ? <img src={avatarDataUrl} alt={`${user?.name ?? 'Your'} profile`} />
              : user?.name.charAt(0).toUpperCase() || <UserRound />}
          </div>
          <h2>{user?.name ?? 'Your profile'}</h2>
          <p>{user?.email}</p>
          <span className="badge">Personal account</span>
        </section>
        <section className="panel settings-panel profile-form-panel">
          <div className="settings-intro"><h2>Personal information</h2><p>Update how your profile and regional preferences appear in FINCREST.</p></div>
          <form className="form-grid" onSubmit={submit}>
            <label>Full name<input value={profile.name} onChange={(event) => setProfile({ ...profile, name: event.target.value })} required minLength={2} maxLength={100} /></label>
            <label>Email address<input value={user?.email ?? ''} disabled /><small>Email changes are not available yet.</small></label>
            <label>Preferred currency<select value={profile.preferredCurrency} onChange={(event) => setProfile({ ...profile, preferredCurrency: event.target.value })}><option>NGN</option><option>USD</option><option>GBP</option><option>EUR</option></select><small>Controls currency formatting only; it does not convert balances or transactions.</small></label>
            <label>Timezone<input value={profile.timezone} onChange={(event) => setProfile({ ...profile, timezone: event.target.value })} required /></label>
            <label>Date format<select value={profile.dateFormat} onChange={(event) => setProfile({ ...profile, dateFormat: event.target.value })}><option>DD/MM/YYYY</option><option>MM/DD/YYYY</option><option>YYYY-MM-DD</option></select></label>
            <label className="span-two">Profile photo<input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => void selectAvatar(event)} disabled={mutation.isPending} /><small>JPEG, PNG, or WebP; up to 5 MB. The image is resized before saving.</small></label>
            {avatarDataUrl && <button className="secondary span-two" type="button" onClick={() => { setAvatarDataUrl(null); setAvatarError('') }} disabled={mutation.isPending}>Remove photo</button>}
            {avatarError && <div className="error-banner span-two" role="alert">{avatarError}</div>}
            {mutation.isError && <div className="error-banner span-two" role="alert">{(mutation.error as Error).message}</div>}
            <div className="span-two"><button className="primary" disabled={mutation.isPending}>{mutation.isPending ? 'Saving…' : 'Save profile'}</button>{mutation.isSuccess && <span className="saved" role="status">Profile saved</span>}</div>
          </form>
        </section>
      </div>
    </>
  )
}

export default function App() {
  useEffect(() => {
    const savedTheme = window.localStorage.getItem('finora-theme')
    applyTheme(savedTheme === 'light' ? 'light' : 'dark')
  }, [])
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/login" element={<AuthPage mode="login" />} />
      <Route path="/register" element={<AuthPage mode="register" />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/app/*" element={<AppShell />} />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  )
}

function PageHeader({ title, action, onAction }: { title: string; action?: string; onAction?: () => void }) {
  return (
    <div className="page-header">
      <div><p className="page-kicker">FINCREST</p><h1>{title}</h1></div>
      {action && <button className="primary small" onClick={onAction}>+ {action}</button>}
    </div>
  )
}

function Dashboard() {
  const { data: summary } = useQuery({ queryKey: ['summary'], queryFn: () => api('/reports/summary') })
  const { data: transactions } = useQuery<RecordItem[]>({ queryKey: ['recent'], queryFn: () => api('/transactions?limit=6').then((v) => v.items) })
  const chart = [
    { name: 'Jan', income: 420, expense: 280 }, { name: 'Feb', income: 510, expense: 320 },
    { name: 'Mar', income: 470, expense: 290 }, { name: 'Apr', income: 620, expense: 380 },
    { name: 'May', income: 590, expense: 340 }, { name: 'Jun', income: 720, expense: 420 },
  ]
  return (
    <>
      <PageHeader title="Financial overview" />
      <div className="metric-grid">
        <Metric label="Total balance" value={money(summary?.totalBalance)} icon={WalletCards} tone="green" />
        <Metric label="Total income" value={money(summary?.totalIncome)} icon={ArrowDownLeft} tone="blue" />
        <Metric label="Total expenses" value={money(summary?.totalExpenses)} icon={ArrowUpRight} tone="red" />
        <Metric label="Net cash flow" value={money(summary?.netCashFlow)} icon={LineChart} tone="violet" />
      </div>
      <div className="dashboard-grid">
        <section className="panel cash-flow">
          <div className="panel-head"><div><p>Cash flow</p><h3>Monthly movement</h3></div><select><option>Last 6 months</option></select></div>
          <ResponsiveContainer width="100%" height={260}>
            <AreaChart data={chart}><defs><linearGradient id="income" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#10b981" stopOpacity={.35}/><stop offset="95%" stopColor="#10b981" stopOpacity={0}/></linearGradient></defs><CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#26322f"/><XAxis dataKey="name" stroke="#7d8b87"/><YAxis stroke="#7d8b87"/><Tooltip/><Area type="monotone" dataKey="income" stroke="#10b981" fill="url(#income)" strokeWidth={2}/><Area type="monotone" dataKey="expense" stroke="#ef6a6a" fill="transparent" strokeWidth={2}/></AreaChart>
          </ResponsiveContainer>
        </section>
        <section className="panel"><div className="panel-head"><div><p>Recent activity</p><h3>Transactions</h3></div><Link to="/app/transactions">View all</Link></div>
          <div className="transaction-list">
            {transactions?.length ? transactions.map((item) => <div className="transaction-row" key={item.id}><div className={`txn-icon ${item.type.toLowerCase()}`}><ArrowDownLeft size={17}/></div><div><strong>{item.description}</strong><small>{item.account?.name} · {new Date(item.date).toLocaleDateString()}</small></div><b className={item.type === 'INCOME' ? 'positive' : item.type === 'EXPENSE' ? 'negative' : ''}>{item.type === 'INCOME' ? '+' : item.type === 'EXPENSE' ? '-' : ''}{money(item.amount)}</b></div>) : <Empty label="No transactions yet" />}
          </div>
        </section>
      </div>
    </>
  )
}

function Metric({ label, value, icon: Icon, tone }: { label: string; value: string; icon: typeof WalletCards; tone: string }) {
  return <article className="metric"><div className={`metric-icon ${tone}`}><Icon size={19}/></div><div><small>{label}</small><strong>{value}</strong></div></article>
}

function Empty({ label }: { label: string }) {
  return <div className="empty"><ReceiptText size={28}/><p>{label}</p></div>
}

function Transactions() {
  const qc = useQueryClient()
  const [show, setShow] = useState(false)
  const [search, setSearch] = useState('')
  const { data, isLoading } = useQuery({ queryKey: ['transactions', search], queryFn: () => api(`/transactions?search=${encodeURIComponent(search)}&limit=50`) })
  const { data: accounts } = useQuery<RecordItem[]>({ queryKey: ['accounts'], queryFn: () => api('/accounts') })
  const { data: categories } = useQuery<RecordItem[]>({ queryKey: ['categories'], queryFn: () => api('/categories') })
  const mutation = useMutation({ mutationFn: (body: RecordItem) => api('/transactions', { method: 'POST', body: JSON.stringify(body) }), onSuccess: () => { qc.invalidateQueries({ queryKey: ['transactions'] }); qc.invalidateQueries({ queryKey: ['summary'] }); qc.invalidateQueries({ queryKey: ['accounts'] }); setShow(false) } })
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const f = new FormData(e.currentTarget)
    mutation.mutate({ accountId: f.get('accountId'), type: f.get('type'), amount: Number(f.get('amount')), description: f.get('description'), categoryId: f.get('categoryId') || undefined, destinationAccountId: f.get('destinationAccountId') || undefined, date: f.get('date'), paymentMethod: f.get('paymentMethod') })
  }
  return <>
    <PageHeader title="Transactions" action="Add transaction" onAction={() => setShow(true)} />
    <div className="toolbar"><input placeholder="Search transactions…" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
    <section className="panel table-panel">
      {isLoading ? <div className="empty"><div className="spinner"/></div> : data?.items?.length ? <div className="table-wrap"><table><thead><tr><th>Description</th><th>Type</th><th>Account</th><th>Date</th><th className="right">Amount</th></tr></thead><tbody>{data.items.map((item: RecordItem) => <tr key={item.id}><td><strong>{item.description}</strong></td><td><span className={`badge ${item.type.toLowerCase()}`}>{item.type}</span></td><td>{item.account?.name}</td><td>{new Date(item.date).toLocaleDateString()}</td><td className={`right ${item.type === 'INCOME' ? 'positive' : item.type === 'EXPENSE' ? 'negative' : ''}`}>{item.type === 'INCOME' ? '+' : item.type === 'EXPENSE' ? '-' : ''}{money(item.amount)}</td></tr>)}</tbody></table></div> : <Empty label="No transactions match your filters" />}
    </section>
    {show && <Modal title="New transaction" close={() => setShow(false)}><form className="form-grid" onSubmit={submit}>
      <label>Description<input name="description" required placeholder="e.g. Monthly salary"/></label>
      <label>Amount<input name="amount" type="number" min="0.01" step="0.01" required/></label>
      <label>Type<select name="type"><option>EXPENSE</option><option>INCOME</option><option>TRANSFER</option></select></label>
      <label>Account<select name="accountId" required>{accounts?.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
      <label>Destination (transfer)<select name="destinationAccountId"><option value="">None</option>{accounts?.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
      <label>Category<select name="categoryId"><option value="">Uncategorized</option>{categories?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
      <label>Date<input name="date" type="date" required defaultValue={new Date().toISOString().slice(0, 10)}/></label>
      <label>Payment method<input name="paymentMethod" placeholder="Card, bank, cash…"/></label>
      {mutation.isError && <div className="error-banner span-two">{(mutation.error as Error).message}</div>}
      <button className="primary span-two" disabled={mutation.isPending}>Save transaction</button>
    </form></Modal>}
  </>
}

function Modal({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  return <div className="modal-layer"><button className="modal-backdrop" onClick={close}/><div className="modal"><div className="modal-head"><h2>{title}</h2><button className="icon-button" onClick={close}><X size={18}/></button></div>{children}</div></div>
}

function Accounts() {
  const qc = useQueryClient(); const [show, setShow] = useState(false)
  const { data: accounts, isLoading } = useQuery<RecordItem[]>({ queryKey: ['accounts'], queryFn: () => api('/accounts') })
  const mutation = useMutation({ mutationFn: (body: RecordItem) => api('/accounts', { method: 'POST', body: JSON.stringify(body) }), onSuccess: () => { qc.invalidateQueries({ queryKey: ['accounts'] }); setShow(false) } })
  function submit(e: FormEvent<HTMLFormElement>) { e.preventDefault(); const f = new FormData(e.currentTarget); mutation.mutate({ name:f.get('name'), type:f.get('type'), currency:f.get('currency'), openingBalance:Number(f.get('openingBalance')), description:f.get('description') }) }
  return <>
    <PageHeader title="Financial accounts" action="Add account" onAction={() => setShow(true)} />
    {isLoading ? <div className="panel empty"><div className="spinner"/></div> : <div className="card-grid">{accounts?.map((a) => <article className="account-card" key={a.id}><div className="account-icon"><Landmark/></div><div><small>{a.type.replace('_',' ')}</small><h3>{a.name}</h3><strong>{money(a.currentBalance,a.currency)}</strong></div><span className="badge">Active</span></article>)}{!accounts?.length && <div className="panel empty span-full"><Landmark/><p>Add your first financial account</p></div>}</div>}
    {show && <Modal title="Add account" close={() => setShow(false)}><form className="form-grid" onSubmit={submit}>
      <label>Account name<input name="name" required placeholder="Main checking"/></label><label>Account type<select name="type"><option>CASH</option><option>SAVINGS</option><option>CURRENT</option><option>CREDIT_CARD</option><option>DIGITAL_WALLET</option><option>OTHER</option></select></label>
      <label>Currency<select name="currency"><option>NGN</option><option>USD</option><option>GBP</option><option>EUR</option></select></label><label>Opening balance<input name="openingBalance" type="number" step="0.01" defaultValue="0"/></label>
      <label className="span-two">Description<input name="description" placeholder="Optional details"/></label>{mutation.isError&&<div className="error-banner span-two">{(mutation.error as Error).message}</div>}<button className="primary span-two" disabled={mutation.isPending}>Create account</button>
    </form></Modal>}
  </>
}

function Budgets() {
  const qc=useQueryClient(); const [show,setShow]=useState(false)
  const {data:budgets}=useQuery<RecordItem[]>({queryKey:['budgets'],queryFn:()=>api('/budgets')})
  const {data:categories}=useQuery<RecordItem[]>({queryKey:['categories'],queryFn:()=>api('/categories')})
  const mutation=useMutation({mutationFn:(body:RecordItem)=>api('/budgets',{method:'POST',body:JSON.stringify(body)}),onSuccess:()=>{qc.invalidateQueries({queryKey:['budgets']});setShow(false)}})
  function submit(e:FormEvent<HTMLFormElement>){e.preventDefault();const f=new FormData(e.currentTarget);mutation.mutate({name:f.get('name'),amount:Number(f.get('amount')),categoryId:f.get('categoryId'),period:f.get('period'),startDate:f.get('startDate')})}
  return <><PageHeader title="Budgets" action="Create budget" onAction={()=>setShow(true)} /><div className="card-grid">{budgets?.map((b)=><article className="budget-card" key={b.id}><div className="budget-top"><div><small>{b.category?.name}</small><h3>{b.name}</h3></div><span className="badge">{b.status}</span></div><strong>{money(b.amount)}</strong><div className="progress"><span style={{width:'38%'}}/></div><div className="budget-meta"><span>38% used</span><span>{b.period}</span></div></article>)}{!budgets?.length&&<div className="panel empty span-full"><WalletCards/><p>Create a budget to begin tracking spending</p></div>}</div>{show&&<Modal title="Create budget" close={()=>setShow(false)}><form className="form-grid" onSubmit={submit}><label>Name<input name="name" required/></label><label>Amount<input name="amount" type="number" step="0.01" required/></label><label>Category<select name="categoryId" required>{categories?.filter((c)=>c.type==='EXPENSE').map((c)=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label><label>Period<select name="period"><option>monthly</option><option>weekly</option><option>yearly</option></select></label><label className="span-two">Start date<input name="startDate" type="date" required defaultValue={new Date().toISOString().slice(0,10)}/></label><button className="primary span-two" disabled={mutation.isPending}>Create budget</button></form></Modal>}</>
}

function Landing() {
  const navigate = useNavigate()
  return (
    <main className="landing">
      <nav className="landing-nav">
        <Logo />
        <div className="nav-actions">
          <button className="text-button" onClick={() => navigate('/login')}>Log in</button>
          <button className="primary small" onClick={() => navigate('/register')}>Get Started</button>
        </div>
      </nav>
      <section className="hero-section">
        <motion.div initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} className="hero-copy">
          <div className="eyebrow"><ShieldCheck size={15} /> Private by design</div>
          <h1>Your money.<br /><span>Clearly managed.</span></h1>
          <p>One secure place to track spending, grow savings, manage budgets, and make confident financial decisions.</p>
          <div className="hero-actions">
            <button className="primary" onClick={() => navigate('/register')}>Get Started <ChevronRight size={17} /></button>
            <a className="secondary" href="#features">Explore Features</a>
          </div>
        </motion.div>
        <motion.div initial={{ opacity: 0, scale: .96 }} animate={{ opacity: 1, scale: 1 }} transition={{ delay: .12 }} className="preview">
          <div className="preview-top"><Logo /><span>•••</span></div>
          <div className="preview-grid">
            <div className="preview-card wide"><small>Total balance</small><strong>₦2,840,500</strong><span className="positive">+8.2% this month</span></div>
            <div className="preview-card"><small>Income</small><strong>₦720,000</strong></div>
            <div className="preview-card"><small>Expenses</small><strong>₦346,800</strong></div>
          </div>
          <div className="preview-chart">
            {[35,44,38,58,52,68,64,76,71,88,82,96].map((h, i) => <span key={i} style={{ height: `${h}%` }} />)}
          </div>
        </motion.div>
      </section>
      <section id="features" className="feature-grid">
        {[
          [WalletCards, 'All accounts', 'See every balance and movement in one clear view.'],
          [Target, 'Budget with purpose', 'Set limits and stay ahead of every spending category.'],
          [Goal, 'Reach savings goals', 'Track contributions and estimate what to save monthly.'],
          [ShieldCheck, 'Secure by default', 'Protected sessions, isolated records, and encrypted passwords.'],
        ].map(([Icon, title, text]) => {
          const FeatureIcon = Icon as typeof WalletCards
          return <article key={String(title)}><FeatureIcon /><h3>{String(title)}</h3><p>{String(text)}</p></article>
        })}
      </section>
    </main>
  )
}

function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const navigate = useNavigate()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true); setError('')
    const form = new FormData(event.currentTarget)
    const payload = mode === 'register'
      ? { name: form.get('name'), email: form.get('email'), password: form.get('password'), preferredCurrency: form.get('currency') }
      : { email: form.get('email'), password: form.get('password') }
    try {
      await api(`/auth/${mode}`, { method: 'POST', body: JSON.stringify(payload) })
      navigate('/app')
    } catch (e) { setError((e as Error).message) }
    finally { setBusy(false) }
  }
  return (
    <main className="auth-page">
      <Link to="/" className="auth-logo"><Logo /></Link>
      <form className="auth-card" onSubmit={submit}>
        <div className="auth-heading"><small>Welcome to FINCREST</small><h1>{mode === 'login' ? 'Welcome back' : 'Create your account'}</h1></div>
        {error && <div className="error-banner">{error}</div>}
        {mode === 'register' && <label>Full name<input name="name" required minLength={2} placeholder="Ada Okafor" /></label>}
        <label>Email address<input name="email" type="email" required placeholder="you@example.com" /></label>
        <label>Password<input name="password" type="password" required minLength={8} placeholder="At least 8 characters" /></label>
        {mode === 'login' && <Link className="forgot-link" to="/forgot-password">Forgot password?</Link>}
        {mode === 'register' && <label>Preferred currency<select name="currency" defaultValue="NGN"><option>NGN</option><option>USD</option><option>GBP</option><option>EUR</option></select></label>}
        <button className="primary full" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Log in' : 'Create account'}</button>
        <p className="auth-switch">{mode === 'login' ? 'New to FINCREST?' : 'Already have an account?'} <Link to={mode === 'login' ? '/register' : '/login'}>{mode === 'login' ? 'Create account' : 'Log in'}</Link></p>
      </form>
    </main>
  )
}

function ForgotPasswordPage() {
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [resetToken, setResetToken] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setBusy(true)
    setError('')
    setMessage('')
    setResetToken('')
    const form = new FormData(event.currentTarget)
    try {
      const result = await api('/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email: form.get('email') }),
      }) as { message: string; developmentResetToken?: string }
      setMessage(result.message)
      setResetToken(result.developmentResetToken ?? '')
    } catch (requestError) {
      setError((requestError as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="auth-page">
      <Link to="/" className="auth-logo"><Logo /></Link>
      <form className="auth-card" onSubmit={submit}>
        <div className="auth-heading"><small>Account recovery</small><h1>Forgot password?</h1></div>
        <p className="auth-description">Enter your email and we’ll send password reset instructions if an account matches.</p>
        {error && <div className="error-banner" role="alert">{error}</div>}
        {message && <div className="success-banner" role="status">{message}</div>}
        <label>Email address<input name="email" type="email" required placeholder="you@example.com" /></label>
        <button className="primary full" disabled={busy}>{busy ? 'Sending…' : 'Send reset link'}</button>
        {resetToken && <Link className="dev-reset-link" to={`/reset-password?token=${encodeURIComponent(resetToken)}`}>Continue to reset password</Link>}
        <p className="auth-switch"><Link to="/login">Back to log in</Link></p>
      </form>
    </main>
  )
}

function ResetPasswordPage() {
  const location = useLocation()
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(false)
  const [busy, setBusy] = useState(false)
  const token = new URLSearchParams(location.search).get('token') ?? ''

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    const form = new FormData(event.currentTarget)
    const password = String(form.get('password') ?? '')
    if (password !== form.get('confirmPassword')) {
      setError('Passwords do not match')
      return
    }
    setBusy(true)
    try {
      await api('/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ token, password }),
      })
      setSuccess(true)
    } catch (requestError) {
      setError((requestError as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="auth-page">
      <Link to="/" className="auth-logo"><Logo /></Link>
      <form className="auth-card" onSubmit={submit}>
        <div className="auth-heading"><small>Account recovery</small><h1>Choose a new password</h1></div>
        {error && <div className="error-banner" role="alert">{error}</div>}
        {!token && !success && <div className="error-banner" role="alert">This reset link is missing or invalid. Request a new one.</div>}
        {success ? (
          <div className="success-banner" role="status">Your password has been reset. Please log in with your new password.</div>
        ) : (
          <>
            <label>New password<input name="password" type="password" required minLength={8} pattern="(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9]).{8,}" title="Use at least 8 characters, including uppercase, lowercase, and a number." autoComplete="new-password" /></label>
            <label>Confirm new password<input name="confirmPassword" type="password" required minLength={8} autoComplete="new-password" /></label>
            <button className="primary full" disabled={busy || !token}>{busy ? 'Updating…' : 'Reset password'}</button>
          </>
        )}
        {success ? <Link className="primary full" to="/login">Back to log in</Link> : <p className="auth-switch"><Link to="/login">Back to log in</Link></p>}
      </form>
    </main>
  )
}

const navItems = [
  ['/app', LayoutDashboard, 'Overview'],
  ['/app/transactions', ReceiptText, 'Transactions'],
  ['/app/accounts', Landmark, 'Accounts'],
  ['/app/budgets', WalletCards, 'Budgets'],
  ['/app/goals', Goal, 'Savings Goals'],
  ['/app/recurring', Repeat2, 'Recurring'],
  ['/app/reports', LineChart, 'Reports'],
  ['/app/debt', CreditCard, 'Debts'],
  ['/app/notifications', Bell, 'Notifications'],
  ['/app/profile', UserRound, 'Profile'],
  ['/app/settings', SettingsIcon, 'Settings'],
] as const

function AppShell() {
  const [mobileOpen, setMobileOpen] = useState(false)
  const location = useLocation()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { data: user, isLoading } = useQuery<User>({ queryKey: ['me'], queryFn: () => api('/auth/me') })
  useEffect(() => {
    if (user?.theme) applyTheme(user.theme)
    if (user?.preferredCurrency && supportedCurrencies.includes(user.preferredCurrency)) {
      window.localStorage.setItem('finora-currency', user.preferredCurrency)
    }
  }, [user?.theme, user?.preferredCurrency])
  useEffect(() => { setMobileOpen(false) }, [location.pathname])
  if (isLoading) return <div className="loading-screen"><Logo /><div className="spinner" /></div>
  if (!user) return <Navigate to="/login" replace />
  async function logout() {
    try {
      await api('/auth/logout', { method: 'POST' })
    } catch (error) {
      console.error('Could not confirm server logout', error)
    }
    queryClient.clear()
    navigate('/login')
  }
  function toggleTheme() {
    const theme: Theme = document.documentElement.dataset.theme === 'light' ? 'dark' : 'light'
    applyTheme(theme)
    void api('/settings', { method: 'PATCH', body: JSON.stringify({ theme }) })
      .then((settings: User) => queryClient.setQueryData(['me'], (current: User | undefined) => current ? { ...current, ...settings } : settings))
      .catch((error: unknown) => console.error('Could not save theme preference', error))
  }
  return (
    <div className="app-shell">
      <aside className={mobileOpen ? 'sidebar open' : 'sidebar'}>
        <div className="sidebar-head"><Logo /><button className="icon-button close" onClick={() => setMobileOpen(false)}><X /></button></div>
        <nav>{navItems.map(([path, Icon, label]) => (
          <Link key={path} to={path} className={location.pathname === path ? 'nav-link active' : 'nav-link'}>
            <Icon size={18} /><span>{label}</span>
          </Link>
        ))}</nav>
        <button className="nav-link logout" onClick={logout}><LogOut size={18} /><span>Log out</span></button>
      </aside>
      {mobileOpen && <button className="backdrop" onClick={() => setMobileOpen(false)} aria-label="Close menu" />}
      <div className="main-area">
        <header className="topbar">
          <button className="icon-button menu" onClick={() => setMobileOpen(true)}><Menu /></button>
          <div className="topbar-actions">
            <button className="icon-button" aria-label={`Switch to ${document.documentElement.dataset.theme === 'light' ? 'dark' : 'light'} theme`} onClick={toggleTheme}><Sun size={18} /></button>
            <Link className="icon-button" to="/app/notifications" aria-label="Notifications"><Bell size={18} /></Link>
            <Link to="/app/profile" className="avatar avatar-link" aria-label="Open profile">{user.name.charAt(0).toUpperCase()}</Link>
          </div>
        </header>
        <motion.main key={location.pathname} initial={{ opacity: 0, y: 5 }} animate={{ opacity: 1, y: 0 }} className="content">
          <Routes>
            <Route index element={<Dashboard />} />
            <Route path="transactions" element={<Transactions />} />
            <Route path="accounts" element={<Accounts />} />
            <Route path="budgets" element={<Budgets />} />
            <Route path="goals" element={<SavingsGoals />} />
            <Route path="recurring" element={<Recurring />} />
            <Route path="reports" element={<Reports />} />
            <Route path="debt" element={<Debts />} />
            <Route path="notifications" element={<Notifications />} />
            <Route path="profile" element={<ProfilePage />} />
            <Route path="settings" element={<AppSettings />} />
          </Routes>
        </motion.main>
      </div>
    </div>
  )
}
