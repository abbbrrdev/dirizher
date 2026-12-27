import '@xterm/xterm/css/xterm.css'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { Island } from './pages/Island'
import './styles.css'

createRoot(document.getElementById('root')!).render(location.hash === '#island' ? <Island /> : <App />)
