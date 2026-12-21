// element-plus 中文语言包无类型声明，按官方 Language 结构补模块声明
declare module 'element-plus/dist/locale/zh-cn.mjs' {
  import type { Language } from 'element-plus/es/locale';
  const zhCn: Language;
  export default zhCn;
}

// Vite ?url 资产导入（pdfjs worker 等）无类型声明，统一按字符串 URL 处理
declare module '*?url' {
  const url: string;
  export default url;
}

