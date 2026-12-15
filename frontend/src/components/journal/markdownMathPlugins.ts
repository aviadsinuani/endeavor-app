import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import "katex/dist/katex.min.css";

export interface LoadedMathPlugins {
  remarkMath: typeof remarkMath;
  rehypeKatex: typeof rehypeKatex;
}

export function getMathPlugins(): LoadedMathPlugins {
  return { remarkMath, rehypeKatex };
}
