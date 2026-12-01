// esbuild 以文本形式导入 CSS（loader: '.css': 'text'）
declare module '*.css' {
  const css: string;
  export default css;
}
