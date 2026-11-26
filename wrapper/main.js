// Strike 3D для ПК: окно, которое открывает игру с сервера Render.
// Адрес сервера — тот же, что в capacitor.config.json.
const { app, BrowserWindow } = require('electron');

const GAME_URL = 'https://ВАШ-АДРЕС.onrender.com';

function createWindow() {
  const win = new BrowserWindow({
    width: 1280,
    height: 720,
    title: 'Strike 3D',
    autoHideMenuBar: true,
    backgroundColor: '#000000',
  });
  win.loadURL(GAME_URL);
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => app.quit());
