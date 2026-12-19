import './styles/main.css';
import { GameApp } from './GameApp';

const root = document.getElementById('app');
if (root) {
  const app = new GameApp(root);
  app.start();
}
