import ReactDOM from 'react-dom/client';
import App from './App';
import './styles.css';
import './styles/auth.css';
import './styles/intro.css';
import './styles/transitions.css';
import './styles/settings.css';
import './settings/settingsStore';
import '@fontsource/noto-sans-jp/japanese-400.css';
import '@fontsource/noto-sans-jp/japanese-600.css';
import '@fontsource/noto-sans-kr/korean-400.css';
import '@fontsource/noto-sans-kr/korean-600.css';
import '@fontsource/noto-sans-sc/chinese-simplified-400.css';
import '@fontsource/noto-sans-sc/chinese-simplified-600.css';


ReactDOM.createRoot(document.getElementById('root')!).render(<App />);
