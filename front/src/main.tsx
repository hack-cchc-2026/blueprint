import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import './index.css';
import { App } from './App';
import { ViewBoundary } from './industrial/ViewBoundary';

import { takeDemoLink } from './lib/live-demo';

takeDemoLink();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ViewBoundary>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </ViewBoundary>
  </StrictMode>,
);
