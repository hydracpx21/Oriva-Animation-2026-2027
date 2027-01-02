import ReactDOM from 'react-dom/client';
import { installApiBaseInterceptors } from './lib/apiBase';
import App from './App';
import './styles.css';
import './styles/intro.css';
import './styles/transitions.css';
import './styles/settings.css';
import './styles/visual-scripting.css';
import './styles/auth-browser.css';
import './styles/orvia-fs.css';
import './styles/ui2d.css';
import './styles/extensions-mcp.css';
import './styles/collab.css';
import './styles/export-dialog.css';
import './styles/color-wheel.css';
import './styles/motion.css';
import './styles/mobile-editor.css';
import './settings/settingsStore';
import '@fontsource/noto-sans-jp/japanese-400.css';
import '@fontsource/noto-sans-jp/japanese-600.css';
import '@fontsource/noto-sans-kr/korean-400.css';
import '@fontsource/noto-sans-kr/korean-600.css';
import '@fontsource/noto-sans-sc/chinese-simplified-400.css';
import '@fontsource/noto-sans-sc/chinese-simplified-600.css';


installApiBaseInterceptors();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <App />,
);

