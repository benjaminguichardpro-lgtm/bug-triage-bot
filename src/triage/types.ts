export interface Issue {
  number: number;
  title: string;
  body: string;
  url: string;
}

export interface Duplicate {
  number: number;
  reason: string;
}

/** What the model proposes. Nothing here is written to GitHub without a click. */
export interface Triage {
  title: string;
  body: string;
  duplicates: Duplicate[];
}
