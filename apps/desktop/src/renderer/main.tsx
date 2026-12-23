import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { Widget } from './Widget';
import './styles.css';

const container = document.getElementById('root');
if (!container) {
  throw new Error('Root element #root not found.');
}

const params = new URLSearchParams(window.location.search);
const isWidget = params.get('view') === 'widget';

createRoot(container).render(
  <StrictMode>{isWidget ? <Widget /> : <App />}</StrictMode>
);
