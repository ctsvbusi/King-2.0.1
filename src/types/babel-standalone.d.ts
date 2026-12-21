declare module '@babel/standalone' {
  export interface TransformOptions {
    filename?: string;
    presets?: Array<string | [string, Record<string, unknown>]>;
    plugins?: Array<string | [string, Record<string, unknown>]>;
    sourceType?: 'script' | 'module' | 'unambiguous';
    compact?: boolean;
    comments?: boolean;
  }
  export interface TransformResult {
    code?: string | null;
  }
  export function transform(code: string, options?: TransformOptions): TransformResult;
}
