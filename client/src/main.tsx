import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './style.css';
import './theme.css';
import './viewer.css';
import './dashboard.css';
import './live-wall.css';
import './preferences.css';
import './beiral.css';

createRoot(document.getElementById('root')!).render(<React.StrictMode><App /></React.StrictMode>);
