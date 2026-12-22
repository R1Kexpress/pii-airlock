import { mountDemo } from './demo';
import './styles.css';

const demoRoot = document.querySelector<HTMLElement>('#live-demo');
if (demoRoot) {
  mountDemo(demoRoot);
}

const yearEl = document.querySelector<HTMLElement>('#year');
if (yearEl) {
  yearEl.textContent = String(new Date().getFullYear());
}