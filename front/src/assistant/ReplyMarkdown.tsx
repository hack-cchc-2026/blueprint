import { memo } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

// Keep navigation in the application's own citation buttons. Replies cannot
// embed remote content, interactive controls or arbitrary HTML.
const elements = [
  'p', 'br', 'strong', 'em', 'del', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
  'ul', 'ol', 'li', 'blockquote', 'hr', 'pre', 'code',
  'table', 'thead', 'tbody', 'tr', 'th', 'td',
];

export const ReplyMarkdown = memo(function ReplyMarkdown({ text, report }: { text: string; report: boolean }) {
  return (
    <div className={report ? 'owl-markdown owl-report' : 'owl-markdown'}>
      <Markdown remarkPlugins={[remarkGfm]} allowedElements={elements} unwrapDisallowed skipHtml>
        {text}
      </Markdown>
    </div>
  );
});
