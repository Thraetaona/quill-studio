declare module '*.py?raw' {
  const text: string
  export default text
}

declare const __BUILD_ID__: string
declare const __BUILD_DIGEST__: string
