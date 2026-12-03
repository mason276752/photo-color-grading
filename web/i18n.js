// Interface text in the language of the browser, from LightCraft's own message catalogs
// (`lightcraft/crates/ui-egui/locales/<code>.json`, copied into `locales/` by the build). English
// is the key; a string a catalog lacks shows in English. EXTRA holds the few strings this page has
// that LightCraft doesn't.

const EXTRA = {
  'zh-hant': {
    'Exit Full Screen': '結束全螢幕',
    'Ratios': '比例',
    'Story': '限時動態',
    'Preset:': '預設集：',
    'No keywords': '沒有關鍵字',
    'Profile Photo': '個人資料相片',
    'Export ready': '匯出完成',
    'Save to Photos…': '儲存到照片…',
    'Share…': '分享…',
    'Saved to Downloads': '已存到「下載」',
    'Long press for export options': '長按可設定匯出選項',
    Open: '開啟',
    'Open a photo': '開啟照片',
    'Drop a photo here, or': '拖放照片到這裡，或',
    'JPEG, PNG, TIFF, WebP and camera raw files. Your photo stays on this device.':
      'JPEG、PNG、TIFF、WebP 與相機 RAW 檔。照片只在本機處理，不會上傳。',
    'Loading the editor…': '正在載入編輯器…',
    'Opening the photo…': '正在開啟照片…',
    'Exporting…': '正在匯出…',
    'Could not open this file': '無法開啟這個檔案',
    'Export failed': '匯出失敗',
    'The editor stopped unexpectedly and was restarted.': '編輯器意外停止，已重新啟動。',
    'Restored your last edit of this photo.': '已還原這張照片上次的編輯。',
    'Long edge': '長邊',
    'Original size': '原始尺寸',
    Share: '分享',
    Download: '下載',
    'Show Overlay': '顯示覆蓋',
    'Remove Hot Pixels': '移除熱像素',
    '3-Way': '三向',
    'Show / hide': '顯示／隱藏',
    'Edits made with': '修圖引擎：',
    'Fit': '符合',
    'This browser cannot run WebAssembly modules in workers.': '這個瀏覽器無法在 Worker 中執行 WebAssembly 模組。',
    Adjustments: '調整',
    'Color wheel': '色輪',
    'Create a mask to adjust part of the photo.': '建立遮色片以調整照片的局部。',
    'Drag to set hue and saturation. Hold Shift to keep the hue, Cmd/Ctrl to keep the saturation, Alt/Option to fine-adjust. Double-click to reset.':
      '拖曳以設定色相與飽和度。按住 Shift 保留色相，Cmd／Ctrl 保留飽和度，Alt／Option 微調。按兩下重設。',
    'Golden Ratio': '黃金比例',
    'Healed {n} dust spot{}': '已修復 {n} 個灰塵斑點',
    'Low Feather': '低端羽化',
    'High Feather': '高端羽化',
    'Moiré': '摩爾紋',
    'Side by Side': '左右並排',
    'Top / Bottom': '上下並排',
    Split: '左右分割',
    'Split Top / Bottom': '上下分割',
    Splits: '分割點',
    'Targeted adjustment on: drag up or down on the photo · Esc to stop': '目標調整已開啟：在照片上向上或向下拖曳 · 按 Esc 停止',
    'Tool Overlay': '工具覆蓋',
    'double-click to reset it': '按兩下以重設',
    '{label} {index} of {n}': '{label} {index}／{n}',
    '{mode} spot {} of {}': '{mode}斑點 {}／{}',
    '{} spot(s) on this photo': '這張照片有 {} 個斑點',
    'Drag on the photo to draw the gradient': '在照片上拖曳以繪製漸層',
    'Drag on the photo from the centre outwards': '在照片上從中心向外拖曳',
    Painting: '繪製中',
    'Color Overlay': '色彩覆蓋',
    'Color Overlay on B&W': '黑白上的色彩覆蓋',
    'Image on Black': '黑底影像',
    'Image on White': '白底影像',
    'White on Black': '黑底白色',
    'Stored in this browser': '儲存在這個瀏覽器',
    '{photos} photos · {stored} KB (from {raw} KB, compressed without loss)': '{photos} 張照片 · {stored} KB（原為 {raw} KB，無損壓縮）',
    'Edits are not stored this time': '這次的編輯不會儲存',
    'Clear Stored Edits…': '清除儲存的編輯…',
    'Delete every edit, history step and version stored in this browser? The photo files are not affected.': '要刪除儲存在這個瀏覽器中的所有編輯、歷史紀錄與版本嗎？照片檔案本身不受影響。',
    'open in another tab': '已在另一個分頁開啟',
    Edited: '已編輯',
    'Copy Settings…': '複製設定…',
    'Check None': '全部取消勾選',
    Spots: '斑點',
    'Decoded by the browser (8 bits per channel): LightCraft can’t read this format in the browser.': '此格式由瀏覽器解碼（每色版 8 位元）：LightCraft 在瀏覽器中無法讀取這個格式。',
    'JPEG, PNG, TIFF, WebP, HEIC, AVIF, JPEG XL, PSD and camera raw files. Your photo stays on this device.':
      'JPEG、PNG、TIFF、WebP、HEIC、AVIF、JPEG XL、PSD 與相機 RAW 檔。照片只在本機處理，不會上傳。',
  },
  'zh-hans': {
    'Exit Full Screen': '退出全屏',
    'Ratios': '比例',
    'Story': '快拍',
    'Preset:': '预设：',
    'No keywords': '没有关键字',
    'Profile Photo': '头像',
    'Export ready': '导出完成',
    'Save to Photos…': '存储到照片…',
    'Share…': '分享…',
    'Saved to Downloads': '已存到“下载”',
    'Long press for export options': '长按可设置导出选项',
    'Full Screen Preview': '全屏预览',
    Open: '打开',
    'Open a photo': '打开照片',
    'Drop a photo here, or': '将照片拖放到这里，或',
    'JPEG, PNG, TIFF, WebP and camera raw files. Your photo stays on this device.':
      'JPEG、PNG、TIFF、WebP 与相机 RAW 文件。照片只在本机处理，不会上传。',
    'Loading the editor…': '正在载入编辑器…',
    'Opening the photo…': '正在打开照片…',
    'Exporting…': '正在导出…',
    'Long edge': '长边',
    'JPEG, PNG, TIFF, WebP, HEIC, AVIF, JPEG XL, PSD and camera raw files. Your photo stays on this device.':
      'JPEG、PNG、TIFF、WebP、HEIC、AVIF、JPEG XL、PSD 与相机 RAW 文件。照片只在本机处理，不会上传。',
    'Original size': '原始尺寸',
    Share: '分享',
    Download: '下载',
  },
};

export let lang = 'en';
let catalog = {};

// The catalog for the browser's languages (`?lang=` overrides), as LightCraft's `Locale::parse_tag`
// picks one: `zh-TW` → zh-hant, `zh-CN` / `zh` → zh-hans, `pt-BR` → pt-br, `de-AT` → de.
function pick(available, tags) {
  for (const raw of tags) {
    const tag = String(raw).split(/[.@]/)[0].replace(/_/g, '-').toLowerCase();
    if (tag === 'en' || tag.startsWith('en-')) return 'en';
    if (available.includes(tag)) return tag;
    const [base, second] = tag.split('-');
    const script = ['hans', 'cn', 'sg'].includes(second) ? 'hans' : ['hant', 'tw', 'hk', 'mo'].includes(second) ? 'hant' : null;
    const found = available.find((c) => c.split('-')[0] === base && (!script || c.endsWith(script) || !c.includes('-')));
    if (found) return found;
    if (base === 'zh') return available.includes('zh-hans') ? 'zh-hans' : null;
  }
  return 'en';
}

export async function loadLanguage(version) {
  const q = version ? `?v=${version}` : '';
  let available = [];
  try {
    available = await (await fetch(`locales/index.json${q}`)).json();
  } catch {
    return;
  }
  const param = new URLSearchParams(location.search).get('lang');
  const tags = param ? [param] : navigator.languages?.length ? navigator.languages : [navigator.language || 'en'];
  lang = pick(available, tags) || 'en';
  if (lang === 'en') return;
  try {
    catalog = await (await fetch(`locales/${lang}.json${q}`)).json();
  } catch {
    catalog = {};
  }
}

export const t = (s) => (s && (catalog[s] || EXTRA[lang]?.[s])) || s;

// `{name}` placeholders by name, `{}` by position, as LightCraft's `tr_format!`.
export function tf(s, vars = {}, ...positional) {
  let i = 0;
  return t(s).replace(/\{(\w*)\}/g, (m, k) => (k ? vars[k] ?? m : positional[i++] ?? m));
}
