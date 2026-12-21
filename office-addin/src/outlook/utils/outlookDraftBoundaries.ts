// Outlook on the web puts #appendonsend and a separator line before the reply
// header; classic Outlook draws its header with a top border.
export const KEPT_HTML_START =
  '#appendonsend, #Signature, #divRplyFwdMsg, [name="_MailAutoSig"], [name="_MailOriginal"], [style*="border-top:solid"], .gmail_quote, .moz-signature, blockquote[type="cite"]';
// Replies carry a dashed or underlined separator line, or (classic Outlook in
// plain text) a header whose first line names the sender's address, followed
// by more "label: value" lines; none of it depends on the language.
export const KEPT_TEXT_START =
  /^(?:-- ?|-{5,}.*-{5,}[ \t]*|_{5,}[ \t]*)$|^>|^[^\s:<>][^:\n<>]{0,40}:[ \t]+[^\n]*<[^<>\s]*@[^<>\s]+>[^\n]*\n(?:[^\s:][^:\n]{0,40}:[^\n]*\n){2}/m;
