import { useMemo, useState, type ComponentPropsWithoutRef } from "react";
import ReactMarkdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";

function normalizeMathDelimiters(input: string): string {
  const parts = input.split(/(```[\s\S]*?```|`[^`\n]+`)/g);
  return parts
    .map((part, idx) => {
      if (idx % 2 === 1) return part;
      return part
        .replace(/\b(US|R|CA|AU|NZ|HK|SG)\$/g, "$1\\$")
        .replace(
          /(^|[\s(])\$(?=\s*\d+(?:[.,]\d+)?(?:\s*[kKmMbB])?(?:[\s.,;:!?)]|$))/g,
          "$1\\$"
        )
        .replace(/\\\[([\s\S]*?)\\\]/g, (_m, inner: string) => `\n$$\n${inner.trim()}\n$$\n`)
        .replace(/\\\(([\s\S]*?)\\\)/g, (_m, inner: string) => `$${inner.trim()}$`);
    })
    .join("");
}

function CodeBlock({ lang, code }: { lang: string; code: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = () => {
    navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="my-3 overflow-hidden rounded-md border border-[#E9E9E7] bg-[#F7F6F3]">
      <div className="flex items-center justify-between border-b border-[#E9E9E7] px-3 py-1 text-[11px] text-[#787774]">
        <span className="font-mono">{lang || "code"}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="cursor-pointer rounded px-1.5 py-0.5 text-[#787774] transition-colors hover:bg-[#EFEFED] hover:text-[#37352F]"
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className="overflow-x-auto p-3 text-[12.5px] leading-relaxed text-[#37352F]">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export function MarkdownBody({ content }: { content: string }) {
  const normalized = useMemo(() => normalizeMathDelimiters(content), [content]);

  return (
    <div className="soma-markdown space-y-2.5 text-[14.5px] leading-[1.68] text-[#37352F]">
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkMath]}
        rehypePlugins={[rehypeKatex]}
        components={{
          h1: ({ children }) => (
            <h1 className="mt-4 mb-1.5 text-[19px] font-semibold tracking-tight text-[#37352F] first:mt-0">
              {children}
            </h1>
          ),
          h2: ({ children }) => (
            <h2 className="mt-4 mb-1.5 border-b border-[#EFEFED] pb-1 text-[16.5px] font-semibold tracking-tight text-[#37352F] first:mt-0">
              {children}
            </h2>
          ),
          h3: ({ children }) => (
            <h3 className="mt-3 mb-1 text-[15px] font-semibold text-[#37352F] first:mt-0">
              {children}
            </h3>
          ),
          h4: ({ children }) => (
            <h4 className="mt-2.5 mb-1 text-[14px] font-semibold text-[#37352F] first:mt-0">
              {children}
            </h4>
          ),
          p: ({ children }) => <p className="whitespace-pre-wrap break-words">{children}</p>,
          ul: ({ children }) => (
            <ul className="my-1.5 list-disc space-y-1 pl-5 marker:text-[#9B9A97]">{children}</ul>
          ),
          ol: ({ children }) => (
            <ol className="my-1.5 list-decimal space-y-1 pl-5 marker:text-[#787774]">{children}</ol>
          ),
          li: ({ children }) => <li className="leading-[1.6]">{children}</li>,
          blockquote: ({ children }) => (
            <blockquote className="my-2.5 border-l-[3px] border-[#37352F]/25 pl-3.5 text-[#5F5E5B]">
              {children}
            </blockquote>
          ),
          hr: () => <hr className="my-4 border-t border-[#E9E9E7]" />,
          a: ({ href, children }) => (
            <a
              href={href}
              target="_blank"
              rel="noreferrer"
              className="underline decoration-[#D3D1CB] underline-offset-2 transition-colors hover:decoration-[#37352F]"
            >
              {children}
            </a>
          ),
          strong: ({ children }) => (
            <strong className="font-semibold text-[#37352F]">{children}</strong>
          ),
          table: ({ children }) => (
            <div className="my-3 overflow-x-auto rounded-md border border-[#E9E9E7]">
              <table className="w-full border-collapse text-left text-[13px]">{children}</table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className="border-b border-[#E9E9E7] bg-[#F7F7F5] text-[#5F5E5B]">
              {children}
            </thead>
          ),
          tbody: ({ children }) => <tbody className="divide-y divide-[#EFEFED]">{children}</tbody>,
          th: ({ children }) => <th className="px-3 py-2 font-medium">{children}</th>,
          td: ({ children }) => <td className="px-3 py-2 align-top">{children}</td>,
          pre: ({ children }) => <>{children}</>,
          code: ({ className, children, ...rest }: ComponentPropsWithoutRef<"code">) => {
            const match = /language-([\w-]+)/.exec(className || "");
            const raw = String(children ?? "");
            const isBlock = Boolean(match) || raw.includes("\n");
            if (isBlock) {
              return <CodeBlock lang={match?.[1] ?? ""} code={raw.replace(/\n$/, "")} />;
            }
            return (
              <code
                {...rest}
                className="rounded bg-[#F1F1EF] px-1.5 py-0.5 font-mono text-[12.5px] text-[#EB5757]"
              >
                {children}
              </code>
            );
          },
          input: ({ checked, ...props }) => (
            <input
              {...props}
              checked={checked}
              readOnly
              className="mr-1.5 align-middle accent-[#37352F]"
            />
          ),
        }}
      >
        {normalized}
      </ReactMarkdown>
    </div>
  );
}
