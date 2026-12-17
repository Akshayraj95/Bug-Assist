// Chrome's customizable <select> (appearance: base-select): <button><selectedcontent/></button> as the first child
// renders the chosen option in the field, so it can be laid out (one line, "…" when long).
import type { DetailedHTMLProps, HTMLAttributes } from 'react';

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      selectedcontent: DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement>;
    }
  }
}
