import { Bug, MessageSquare, AlertCircle } from 'lucide-react';

export const TOOLTIP_BUILTIN_PREVIEW = {
  en: 'Found a bug?',
  de: 'Bug gefunden?',
  fr: 'Vous avez trouvé un bug ?',
  nl: 'Bug gevonden?',
  es: '¿Has encontrado un error?',
  it: 'Hai trovato un bug?',
  ja: 'バグを見つけましたか？',
  'pt-BR': 'Encontrou um problema?',
  zh: '发现缺陷了？',
} as const;

// Available icons for the button
export const AVAILABLE_ICONS = [
  { value: 'bug', label: 'Bug', icon: Bug },
  { value: 'message-square', label: 'Message', icon: MessageSquare },
  { value: 'alert-circle', label: 'Alert', icon: AlertCircle },
] as const;

// Mirrors the widget catalog without pulling the widget into the Admin Console.
export const LAUNCHER_MENU_LABELS = {
  en: {
    launcher: 'Report Bug',
    menu: 'How can we help?',
    close: 'Close menu',
    report: 'Report',
    screenshot: 'Screenshot',
    live: 'Live annotation',
    recording: 'Recording',
  },
  de: {
    launcher: 'Bug melden',
    menu: 'Wie können wir helfen?',
    close: 'Menü schließen',
    report: 'Melden',
    screenshot: 'Screenshot',
    live: 'Live-Markierung',
    recording: 'Aufnahme',
  },
  es: {
    launcher: 'Informar de un error',
    menu: '¿Cómo podemos ayudarte?',
    close: 'Cerrar menú',
    report: 'Informar',
    screenshot: 'Captura de pantalla',
    live: 'Anotación en vivo',
    recording: 'Grabación',
  },
  fr: {
    launcher: 'Signaler un bug',
    menu: 'Comment pouvons-nous vous aider ?',
    close: 'Fermer le menu',
    report: 'Signaler',
    screenshot: "Capture d'écran",
    live: 'Annotation en direct',
    recording: 'Enregistrement',
  },
  it: {
    launcher: 'Segnala bug',
    menu: 'Come possiamo aiutarti?',
    close: 'Chiudi menu',
    report: 'Segnala',
    screenshot: 'Screenshot',
    live: 'Annotazione dal vivo',
    recording: 'Registrazione',
  },
  ja: {
    launcher: 'バグを報告',
    menu: 'ご用件をお選びください',
    close: 'メニューを閉じる',
    report: '報告',
    screenshot: 'スクリーンショット',
    live: 'ライブ注釈',
    recording: '録画',
  },
  nl: {
    launcher: 'Bug melden',
    menu: 'Hoe kunnen we helpen?',
    close: 'Menu sluiten',
    report: 'Melden',
    screenshot: 'Schermafbeelding',
    live: 'Live-annotatie',
    recording: 'Opname',
  },
  'pt-BR': {
    launcher: 'Relatar problema',
    menu: 'Como podemos ajudar?',
    close: 'Fechar menu',
    report: 'Relatar',
    screenshot: 'Captura de tela',
    live: 'Anotação ao vivo',
    recording: 'Gravação',
  },
  zh: {
    launcher: '报告缺陷',
    menu: '请选择您需要的帮助',
    close: '关闭菜单',
    report: '报告',
    screenshot: '截图',
    live: '实时标注',
    recording: '录屏',
  },
} as const;
