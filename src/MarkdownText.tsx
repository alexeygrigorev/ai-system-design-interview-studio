import type { ReactNode } from "react";
import { parseMarkdown, type Inline } from "./markdown";

function renderInline(nodes: Inline[]): ReactNode[] {
  return nodes.map((node, index) => {
    switch (node.type) {
      case "text": return node.text;
      case "strong": return <strong key={index}>{renderInline(node.children)}</strong>;
      case "em": return <em key={index}>{renderInline(node.children)}</em>;
      case "code": return <code key={index}>{node.text}</code>;
      case "link": return <a key={index} href={node.href} target="_blank" rel="noopener noreferrer">{renderInline(node.children)}</a>;
    }
  });
}

export function MarkdownText({ text }: { text: string }) {
  return (
    <div className="markdown">
      {parseMarkdown(text).map((block, index) => {
        switch (block.type) {
          case "heading": return <p key={index} className={`md-heading md-h${Math.min(block.level, 4)}`}>{renderInline(block.children)}</p>;
          case "paragraph": return <p key={index}>{renderInline(block.children)}</p>;
          case "code": return <pre key={index}>{block.text}</pre>;
          case "list": {
            const Tag = block.ordered ? "ol" : "ul";
            return <Tag key={index}>{block.items.map((item, i) => <li key={i}>{renderInline(item)}</li>)}</Tag>;
          }
        }
      })}
    </div>
  );
}
