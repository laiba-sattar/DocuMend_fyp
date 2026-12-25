//! rules.rs — the checks ODIE runs over a document.
//!
//! Three checks today:
//!   1. number conflict — two sentences about the same topic give two different
//!      values for the same thing (PKR 45,000 vs PKR 32,000).
//!   2. claim conflict — two sentences say almost the same thing, but one of
//!      them is negated ("the data is shared" vs "the data is not shared").
//!   3. repetition — a sentence comes back, word for word or almost, or the same
//!      words stand twice in a row.
//!
//! Every check returns Issues with UTF-16 offsets, so the editor can highlight
//! the exact words, and (where possible) Repairs the user can apply with one
//! click.

use crate::numbers::{numbers_in, NumberFact};
use crate::text::{content_words, distinguish, negation, shared_words, similarity, word_spans, words, Sentence};
use std::collections::{HashMap, HashSet};

/// A stretch of the document.
#[derive(Debug, Clone, PartialEq)]
pub struct Span {
    pub start: usize,
    pub end: usize,
}

/// A one-click fix: replace the text between `start` and `end` with `text`.
#[derive(Debug, Clone, PartialEq)]
pub struct Repair {
    pub label: String,
    pub start: usize,
    pub end: usize,
    pub text: String,
}

/// A heading the writer could add (used by the structure checks).
#[derive(Debug, Clone, PartialEq)]
pub struct Suggestion {
    pub title: String,
    pub level: u8,
}

/// Something the engine wants the writer to look at.
#[derive(Debug, Clone, PartialEq)]
pub struct Issue {
    pub id: String,
    /// "contradiction" | "redundancy" (structure and citation come in S8)
    pub kind: String,
    pub title: String,
    pub message: String,
    /// "high" | "medium" | "low"
    pub severity: String,
    /// Where to show it, e.g. "Sentence 2 · Sentence 7".
    pub location: String,
    /// The main place to highlight.
    pub start: usize,
    pub end: usize,
    /// The other places involved in the same issue.
    pub related: Vec<Span>,
    pub repairs: Vec<Repair>,
    /// A heading the editor can add with one click (structure issues only).
    pub suggestion: Option<Suggestion>,
    /// A whole outline the editor can add at once. Used by the one check that
    /// fires when a document has no headings at all, where offering the
    /// sections one at a time would mean eight rounds of the same click.
    pub outline: Vec<Suggestion>,
}

/// Sentences longer than this are ignored by the pair checks (tables, lists of numbers).
const MAX_SENTENCE_WORDS: usize = 120;
/// Safety limit so a very long document can never freeze the worker.
const MAX_SENTENCES: usize = 600;
const MAX_ISSUES: usize = 60;

/// How alike two sentences must be before a repeat is reported.
const REPEAT_SIMILARITY: f64 = 0.7;
/// …and before a negated sentence counts as a conflicting claim.
const CLAIM_SIMILARITY: f64 = 0.5;

/// Word for word, a short sentence counts too. Anything shorter than this is more
/// often a label or an answer that comes back on purpose ("Not at all").
const MIN_REPEAT_WORDS: usize = 4;
/// …and so is what hardly has a word in it ("Phone: 0300 123 4567").
const MIN_REPEAT_DIFFERENT: usize = 3;

struct Prepared<'a> {
    sentence: &'a Sentence,
    /// The sentence's content words (see `content_words`) — what "shared"
    /// means for the checks below.
    words: Vec<String>,
    /// Every word, stopwords included. `distinguish` needs "this"/"another",
    /// which `content_words` drops as too common to signal a shared topic.
    all_words: Vec<String>,
    numbers: Vec<NumberFact>,
    negation: Option<String>,
    /// The same for two sentences that are the same word for word. `None` when
    /// that means nothing: too short, or in one of the places set apart.
    exact: Option<String>,
}

/// Are these enough words to be worth reporting when they come back exactly?
/// Counted by the spaces between them, so a web address is one word.
fn enough_words(text: &str) -> bool {
    let text = text.to_lowercase();
    let list = || text.split_whitespace().filter(|w| w.chars().any(char::is_alphanumeric));
    let different: HashSet<&str> = list().filter(|w| w.chars().any(char::is_alphabetic)).collect();
    list().count() >= MIN_REPEAT_WORDS && different.len() >= MIN_REPEAT_DIFFERENT
}

/// Every word in its order, and every figure with its unit: "$5" and "€5" are the same word.
fn exact_text(sentence: &Sentence, list: &[String], numbers: &[NumberFact]) -> Option<String> {
    let figures: Vec<String> = numbers.iter().map(|n| format!("{}{}", n.value, n.unit)).collect();
    enough_words(&sentence.text).then(|| format!("{}|{}", list.join(" "), figures.join(" ")))
}

/// Runs every check over the document's sentences. `apart` is where a sentence
/// that comes back word for word is not one written twice: the headings and the
/// reference list.
pub fn run(sentences: &[Sentence], apart: &[Span]) -> Vec<Issue> {
    let prepared: Vec<Prepared> = sentences
        .iter()
        .take(MAX_SENTENCES)
        .map(|sentence| {
            let all_words = words(&sentence.text);
            let numbers = numbers_in(sentence);
            let set_apart = apart.iter().any(|span| sentence.start >= span.start && sentence.start < span.end);
            Prepared {
                sentence,
                words: content_words(&sentence.text),
                exact: if set_apart { None } else { exact_text(sentence, &all_words, &numbers) },
                all_words,
                numbers,
                negation: negation(&sentence.text),
            }
        })
        .filter(|p| p.sentence.text.split_whitespace().count() <= MAX_SENTENCE_WORDS)
        .collect();

    let mut issues = Vec::new();
    for (a_index, a) in prepared.iter().enumerate() {
        for b in prepared.iter().skip(a_index + 1) {
            if issues.len() >= MAX_ISSUES {
                return issues;
            }
            if a.exact.is_some() && a.exact == b.exact {
                continue; // the same sentence cannot disagree with itself; reported below
            }
            let shared = shared_words(&a.words, &b.words);
            // "This project" in one sentence and "another project" in the
            // other share the word "project", but are not the same topic.
            let shared = distinguish(&a.all_words, &b.all_words, shared);
            if shared.len() < 2 {
                continue;
            }
            let before = issues.len();
            number_conflicts(a, b, &shared, &mut issues);
            claim_conflict(a, b, &shared, &mut issues);
            // Two sentences that already conflict are not also "a repeat".
            if issues.len() == before {
                repetition(a, b, &mut issues);
            }
        }
    }
    exact_repeats(&prepared, &mut issues);
    issues
}

fn topic(shared: &[String]) -> String {
    shared
        .iter()
        .take(2)
        .cloned()
        .collect::<Vec<String>>()
        .join(" / ")
}

/// Check 1 — the same measurement with two different values.
fn number_conflicts(a: &Prepared, b: &Prepared, shared: &[String], issues: &mut Vec<Issue>) {
    for first in &a.numbers {
        for second in &b.numbers {
            let comparable = first.unit == second.unit
                && (!first.unit.is_empty() || shared.len() >= 3)
                && (first.value - second.value).abs() > f64::EPSILON;
            if !comparable {
                continue;
            }
            let unit_note = if first.unit.is_empty() {
                String::new()
            } else {
                format!(" ({})", first.unit)
            };
            issues.push(Issue {
                id: format!("number-{}-{}", first.start, second.start),
                kind: "contradiction".to_string(),
                title: "Numbers do not match".to_string(),
                message: format!(
                    "{} says {} but {} says {} about the same topic — {}{}.",
                    a.sentence.label(),
                    first.raw,
                    b.sentence.label().to_lowercase(),
                    second.raw,
                    topic(shared),
                    unit_note
                ),
                severity: if first.unit.is_empty() { "medium" } else { "high" }.to_string(),
                location: format!("{} · {}", a.sentence.label(), b.sentence.label()),
                start: first.start,
                end: first.end,
                related: vec![Span { start: second.start, end: second.end }],
                repairs: vec![
                    Repair {
                        label: format!("Use {} everywhere", first.raw),
                        start: second.start,
                        end: second.end,
                        text: first.raw.clone(),
                    },
                    Repair {
                        label: format!("Use {} everywhere", second.raw),
                        start: first.start,
                        end: first.end,
                        text: second.raw.clone(),
                    },
                ],
                suggestion: None,
                outline: Vec::new(),
            });
        }
    }
}

/// Check 2 — the same claim, once plain and once negated.
fn claim_conflict(a: &Prepared, b: &Prepared, shared: &[String], issues: &mut Vec<Issue>) {
    let one_is_negated = a.negation.is_some() != b.negation.is_some();
    if !one_is_negated || shared.len() < 3 {
        return;
    }
    if similarity(&a.words, &b.words) < CLAIM_SIMILARITY {
        return;
    }
    let word = a
        .negation
        .clone()
        .or_else(|| b.negation.clone())
        .unwrap_or_default();
    issues.push(Issue {
        id: format!("claim-{}-{}", a.sentence.start, b.sentence.start),
        kind: "contradiction".to_string(),
        title: "Claims disagree".to_string(),
        message: format!(
            "These two sentences make the same claim about {}, but one of them says \"{}\". Keep one version.",
            topic(shared), word
        ),
        severity: "medium".to_string(),
        location: format!("{} · {}", a.sentence.label(), b.sentence.label()),
        start: a.sentence.start,
        end: a.sentence.end,
        related: vec![Span { start: b.sentence.start, end: b.sentence.end }],
        repairs: Vec::new(), // a human has to decide which version is true
        suggestion: None,
        outline: Vec::new(),
    });
}

/// Check 3 — the same words again: what stands at `again` was already said at `first`.
fn repeat_issue(message: String, location: String, first: Span, again: Span, repair: Span) -> Issue {
    Issue {
        id: format!("repeat-{}-{}", first.start, again.start),
        kind: "redundancy".to_string(),
        title: "Repeated sentence".to_string(),
        message,
        severity: "low".to_string(),
        location,
        start: again.start,
        end: again.end,
        related: vec![first],
        repairs: vec![Repair {
            label: "Delete the repeat".to_string(),
            start: repair.start,
            end: repair.end,
            text: String::new(),
        }],
        suggestion: None,
        outline: Vec::new(),
    }
}

/// Check 3, word for word. Every copy is reported once, against the first one,
/// so a sentence that stands ten times gives nine findings and not forty-five.
fn exact_repeats(prepared: &[Prepared], issues: &mut Vec<Issue>) {
    let mut seen: HashMap<&str, &Sentence> = HashMap::new();
    for item in prepared {
        if issues.len() >= MAX_ISSUES {
            return;
        }
        let Some(exact) = item.exact.as_deref() else {
            continue;
        };
        let b = item.sentence;
        let span = |s: &Sentence| Span { start: s.start, end: s.end };
        if let Some(a) = seen.get(exact) {
            issues.push(repeat_issue(
                format!("{} repeats {} word for word.", b.label(), a.label().to_lowercase()),
                format!("{} · {}", a.label(), b.label()),
                span(a),
                span(b),
                span(b),
            ));
            continue;
        }
        seen.insert(exact, b);
        if let Some((first, again)) = twice_in_a_row(b) {
            issues.push(repeat_issue(
                format!("{} says the same words twice in a row.", b.label()),
                b.label(),
                Span { start: first.start, end: first.end },
                Span { start: again.start, end: again.end },
                Span { start: first.end, end: again.end }, // with the gap between them
            ));
        }
    }
}

/// The same words two times, one after the other, with no full stop between them.
fn twice_in_a_row(sentence: &Sentence) -> Option<(Span, Span)> {
    let spans = word_spans(&sentence.text);
    let list: Vec<&str> = spans.iter().map(|(word, _, _)| word.as_str()).collect();
    let units: Vec<u16> = sentence.text.encode_utf16().collect();
    for from in 0..list.len() {
        for size in MIN_REPEAT_WORDS..=(list.len() - from) / 2 {
            let (first, again) = (from..from + size, from + size..from + 2 * size);
            if list[first.clone()] != list[again.clone()] {
                continue;
            }
            if !enough_words(&String::from_utf16_lossy(&units[spans[from].1..spans[from + size - 1].2])) {
                continue;
            }
            let place = |run: std::ops::Range<usize>| Span {
                start: sentence.start + spans[run.start].1,
                end: sentence.start + spans[run.end - 1].2,
            };
            return Some((place(first), place(again)));
        }
    }
    None
}

/// Check 3, almost word for word.
fn repetition(a: &Prepared, b: &Prepared, issues: &mut Vec<Issue>) {
    if a.words.len() < 5 || b.words.len() < 5 {
        return;
    }
    if a.negation.is_some() != b.negation.is_some() {
        return; // that is a claim conflict, not a repeat
    }
    let score = similarity(&a.words, &b.words);
    if score < REPEAT_SIMILARITY {
        return;
    }
    let span = |s: &Sentence| Span { start: s.start, end: s.end };
    issues.push(repeat_issue(
        format!(
            "{} repeats {} almost word for word ({}% the same).",
            b.sentence.label(),
            a.sentence.label().to_lowercase(),
            (score * 100.0).round() as i64
        ),
        format!("{} · {}", a.sentence.label(), b.sentence.label()),
        span(a.sentence),
        span(b.sentence),
        span(b.sentence),
    ));
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::text::split_sentences;

    fn issues_of(text: &str) -> Vec<Issue> {
        run(&split_sentences(text), &[])
    }

    #[test]
    fn catches_a_budget_conflict() {
        let found = issues_of(
            "The project budget is PKR 45,000 for the lab equipment. \
             Later the same lab equipment budget is PKR 32,000.",
        );
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].kind, "contradiction");
        assert_eq!(found[0].severity, "high");
        assert_eq!(found[0].repairs.len(), 2);
    }

    #[test]
    fn repair_points_at_the_second_number() {
        let text = "The project budget is PKR 45,000 for lab equipment. \
                    The lab equipment budget is PKR 32,000.";
        let found = issues_of(text);
        let repair = &found[0].repairs[0];
        let slice: String = text
            .chars()
            .skip(repair.start)
            .take(repair.end - repair.start)
            .collect();
        assert_eq!(slice, "PKR 32,000");
        assert_eq!(repair.text, "PKR 45,000");
    }

    #[test]
    fn same_number_is_not_an_issue() {
        let found = issues_of(
            "The project budget is PKR 45,000 for lab equipment. \
             The lab equipment budget stays PKR 45,000.",
        );
        assert!(found.is_empty());
    }

    #[test]
    fn a_different_project_is_not_compared() {
        let found = issues_of(
            "The budget for this project is PKR 23,000. \
             Later the budget for this project is PKR 20,000. \
             The budget for another project is PKR 70,000.",
        );
        // The two sentences about "this project" still conflict.
        assert!(found.iter().any(|i| i.title == "Numbers do not match"
            && i.message.contains("23,000")
            && i.message.contains("20,000")));
        // Nothing compares against the unrelated project's figure.
        assert!(!found.iter().any(|i| i.message.contains("70,000")));
    }

    #[test]
    fn the_same_distinguisher_on_both_sides_still_compares() {
        // Two different sentences both calling it "another project" could be
        // talking about the same one; that is still worth a second look.
        let found = issues_of(
            "The budget for another project is PKR 23,000. \
             Later the budget for another project is PKR 20,000.",
        );
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].title, "Numbers do not match");
    }

    #[test]
    fn different_units_are_not_compared() {
        let found = issues_of(
            "The survey covered 45 students from three campus programmes. \
             The campus survey programmes lasted 30 days.",
        );
        assert!(found.is_empty());
    }

    #[test]
    fn catches_a_negated_claim() {
        let found = issues_of(
            "Documents are encrypted before they leave the device. \
             Documents are not encrypted before they leave the device.",
        );
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].title, "Claims disagree");
        assert!(found[0].repairs.is_empty());
    }

    #[test]
    fn catches_a_repeated_sentence() {
        let found = issues_of(
            "The engine analyses every paragraph locally inside the browser. \
             The engine analyses every paragraph locally inside the browser.",
        );
        assert_eq!(found.len(), 1);
        assert_eq!(found[0].kind, "redundancy");
        assert_eq!(found[0].repairs[0].text, "");

        // Word for word, a short one counts too: once for every copy, wherever it stands.
        let short = "There are 3 beaches in the country";
        for between in [". ", "\n", "! They are long. ", "\n\n"] {
            let found = issues_of(&format!("{short}{between}{short}"));
            assert_eq!(found.len(), 1, "{between:?}");
            assert_eq!(found[0].title, "Repeated sentence");
            assert_eq!(found[0].end - found[0].start, short.len());
        }
        assert_eq!(issues_of(&[short; 10].join("\n")).len(), 9);
        assert_eq!(issues_of("The rate rose from 40% to 45%. THE RATE rose from 40% to 45%!").len(), 1);

        // Also with nothing between the two, and the repair takes the gap along.
        let text = format!("Look: {short}  {short} é.");
        let found = issues_of(&text);
        assert_eq!(found.len(), 1);
        let repair = &found[0].repairs[0];
        assert_eq!(format!("{}{}", &text[..repair.start], &text[repair.end..]), format!("Look: {short} é."));
    }

    #[test]
    fn plain_writing_reports_nothing() {
        let found = issues_of(
            "DocuMend keeps documents on the writer's own device. \
             The editor highlights problems while the writer types. \
             Version history keeps a copy every ten minutes.",
        );
        assert!(found.is_empty());

        // Labels and answers come back on purpose, and these only look alike.
        for text in [
            "Not at all.\nNot at all.",
            "Thank you.\nThank you.",
            "Phone: 0300 123 4567\nPhone: 0300 123 4567",
            "There are 3 beaches in the country. There are many lakes in the country.",
            "We ate for $5 there. We ate for €5 there.",
            "He walked on step by step by step and again and again and again.",
            "0 1 0 1 0 1 0 1 0 1 0 1",
            "https://example.org/docs/latest/api/buffer\nhttps://example.org/docs/latest/api/buffer",
            "[the-parts-of-a-plan](the-parts-of-a-plan)",
        ] {
            assert!(issues_of(text).is_empty(), "{text}");
        }

        // A heading and a reference list have checks of their own.
        let text = "How the data was collected\nOxford University Press in Karachi\nHow the data was collected\nOxford University Press in Karachi";
        assert_eq!(issues_of(text).len(), 2);
        let all = Span { start: 0, end: text.len() };
        assert!(run(&split_sentences(text), &[all]).is_empty());
    }
}
