//! The team's layer layout, kept in a committed `.vugent.yaml` at the root of the reviewed folder (ADR 0012), and
//! `GET` and `PUT /api/layout`, which read and save it as JSON.

use std::borrow::Cow;
use std::collections::HashSet;
use std::fmt::Write as _;
use std::path::Path;

use saphyr_parser::{Event, Parser, ScalarStyle, Span};
use serde::{Deserialize, Serialize};

/// The layout file's name, at the root of the reviewed folder.
pub const FILE: &str = ".vugent.yaml";

/// The format version this vugent reads and writes.
const VERSION: u32 = 1;

/// How the layers are drawn.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Shape {
    /// The first layer is the innermost ring.
    #[default]
    Rings,
    /// The first layer is the top band.
    TopDown,
    /// The first layer is the left band.
    LeftRight,
}

impl Shape {
    const ALL: [Shape; 3] = [Shape::Rings, Shape::TopDown, Shape::LeftRight];

    fn word(self) -> &'static str {
        match self {
            Shape::Rings => "rings",
            Shape::TopDown => "top-down",
            Shape::LeftRight => "left-right",
        }
    }
}

/// What a layer is for, which the automatic guesses use, whatever the layer is called or where it is.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    Model,
    Business,
    Storage,
    Entry,
}

impl Role {
    const ALL: [Role; 4] = [Role::Model, Role::Business, Role::Storage, Role::Entry];

    fn word(self) -> &'static str {
        match self {
            Role::Model => "model",
            Role::Business => "business",
            Role::Storage => "storage",
            Role::Entry => "entry",
        }
    }
}

/// A named group of boxes, in the user's order.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Layer {
    pub name: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<Role>,
    /// Paths of top-level boxes, in order along the layer.
    pub boxes: Vec<String>,
}

/// The whole layout, as the file and the browser hold it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Layout {
    pub version: u32,
    pub shape: Shape,
    pub layers: Vec<Layer>,
}

impl Default for Layout {
    /// The four layers of ADR 0011, as rings, used while there is no file.
    fn default() -> Self {
        let layer = |name: &str, role| Layer {
            name: name.to_owned(),
            role: Some(role),
            boxes: Vec::new(),
        };
        Self {
            version: VERSION,
            shape: Shape::Rings,
            layers: vec![
                layer("Model", Role::Model),
                layer("Business", Role::Business),
                layer("Storage", Role::Storage),
                layer("Entry", Role::Entry),
            ],
        }
    }
}

impl Layout {
    /// Keeps every box in the first place it is listed, and only the boxes that `keep` accepts.
    pub fn tidy(&mut self, keep: impl Fn(&str) -> bool) {
        let mut seen = HashSet::new();
        for layer in &mut self.layers {
            layer
                .boxes
                .retain(|path| keep(path) && seen.insert(path.clone()));
        }
    }

    /// Checks a layout the browser sent; the error says what is wrong with it.
    pub fn check(&self) -> Result<(), String> {
        if self.version != VERSION {
            return Err(format!(
                "this vugent saves layout version {VERSION}, not {}",
                self.version
            ));
        }
        for layer in &self.layers {
            if layer.name.trim().is_empty() {
                return Err("a layer has no name".to_owned());
            }
            if let Some(path) = layer.boxes.iter().find(|path| path.is_empty()) {
                return Err(format!(
                    "layer {:?} lists an empty path {path:?}",
                    layer.name
                ));
            }
        }
        Ok(())
    }

    /// The file's text, always written the same way (ADR 0012): keys in a fixed order, one box per line, two spaces
    /// of indent, paths and layer names in double quotes.
    pub fn to_yaml(&self) -> String {
        let mut out = String::new();
        // Writing to a String cannot fail.
        let _ = writeln!(out, "version: {}", self.version);
        let _ = writeln!(out, "shape: {}", self.shape.word());
        if self.layers.is_empty() {
            out.push_str("layers: []\n");
            return out;
        }
        out.push_str("layers:\n");
        for layer in &self.layers {
            let _ = writeln!(out, "  - name: {}", quote(&layer.name));
            if let Some(role) = layer.role {
                let _ = writeln!(out, "    role: {}", role.word());
            }
            if layer.boxes.is_empty() {
                out.push_str("    boxes: []\n");
                continue;
            }
            out.push_str("    boxes:\n");
            for path in &layer.boxes {
                let _ = writeln!(out, "      - {}", quote(path));
            }
        }
        out
    }

    /// Reads the file's text. Anything that isn't a layout, including a path or name that YAML reads as something
    /// other than text, is an error naming the line.
    pub fn from_yaml(text: &str) -> Result<Self, String> {
        if let Some(line) = text.lines().position(|line| {
            ["<<<<<<<", "=======", ">>>>>>>"]
                .iter()
                .any(|marker| line.starts_with(marker))
        }) {
            return Err(format!(
                "line {}: the file has merge conflict markers; resolve the conflict",
                line + 1
            ));
        }
        let node = parse(text)?;
        let Some(node) = node else {
            return Err("the file is empty".to_owned());
        };
        let mut version = None;
        let mut shape = None;
        let mut layers = None;
        for (key, value) in node.mapping("the file")? {
            match key.as_str() {
                "version" => {
                    let number = value.scalar("version")?;
                    let parsed = number
                        .parse::<u32>()
                        .map_err(|_| value.error(&format!("version {number:?} is not a number")))?;
                    if parsed != VERSION {
                        return Err(value.error(&format!(
                            "version {parsed} is not supported; this vugent reads version {VERSION}"
                        )));
                    }
                    version = Some(parsed);
                }
                "shape" => {
                    let word = value.scalar("shape")?;
                    shape = Some(
                        Shape::ALL
                            .into_iter()
                            .find(|shape| shape.word() == word)
                            .ok_or_else(|| {
                                value.error(&format!(
                                    "shape {word:?} is not rings, top-down or left-right"
                                ))
                            })?,
                    );
                }
                "layers" => {
                    layers = Some(
                        value
                            .sequence("layers")?
                            .iter()
                            .map(Node::layer)
                            .collect::<Result<Vec<_>, _>>()?,
                    );
                }
                other => return Err(key.error(&format!("unknown key {other:?}"))),
            }
        }
        let missing = |key: &str| format!("line 1: {key} is missing");
        Ok(Self {
            version: version.ok_or_else(|| missing("version"))?,
            shape: shape.ok_or_else(|| missing("shape"))?,
            layers: layers.ok_or_else(|| missing("layers"))?,
        })
    }
}

/// `text` in YAML's double quotes, escaped so that it reads back the same.
fn quote(text: &str) -> String {
    let mut out = String::with_capacity(text.len() + 2);
    out.push('"');
    for c in text.chars() {
        match c {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\t' => out.push_str("\\t"),
            '\r' => out.push_str("\\r"),
            c if c.is_control() => {
                let _ = write!(out, "\\u{:04x}", u32::from(c));
            }
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// What reading the layout file gave.
#[derive(Debug, Serialize)]
pub struct Read {
    /// The layout, or the default one when there is no file; absent when the file can't be read.
    pub layout: Option<Layout>,
    /// Why the file can't be read, naming the file and, where it can, the line.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
}

/// Reads the layout of the reviewed folder `dir`. Boxes listed twice are kept in their first place only.
pub fn read(dir: &Path) -> Read {
    match read_file(dir) {
        Ok(layout) => {
            let mut layout = layout.unwrap_or_default();
            layout.tidy(|_| true);
            Read {
                layout: Some(layout),
                error: None,
            }
        }
        Err(error) => Read {
            layout: None,
            error: Some(format!("{FILE}: {error}")),
        },
    }
}

/// The layout in the file, or `None` when there is no file.
fn read_file(dir: &Path) -> Result<Option<Layout>, String> {
    let text = match std::fs::read(dir.join(FILE)) {
        Ok(bytes) => String::from_utf8(bytes).map_err(|_| "the file is not UTF-8".to_owned())?,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error.to_string()),
    };
    Layout::from_yaml(&text).map(Some)
}

/// Why a layout could not be saved.
#[derive(Debug)]
pub enum SaveError {
    /// The layout the browser sent is not valid.
    Invalid(String),
    /// The file on disk can't be read, so it is not overwritten.
    Unreadable(String),
    Io(std::io::Error),
}

/// Saves `layout` in the reviewed folder `dir`, keeping only boxes that `exists` and each in its first place. A
/// layout that is already in the file leaves it untouched, and a file that can't be read is never overwritten.
/// Returns the layout as saved.
pub fn save(
    dir: &Path,
    mut layout: Layout,
    exists: impl Fn(&str) -> bool,
) -> Result<Layout, SaveError> {
    layout.check().map_err(SaveError::Invalid)?;
    read_file(dir).map_err(|error| SaveError::Unreadable(format!("{FILE}: {error}")))?;
    layout.tidy(exists);
    let text = layout.to_yaml();
    let path = dir.join(FILE);
    let unchanged = std::fs::read(&path).is_ok_and(|old| old == text.as_bytes());
    if !unchanged {
        std::fs::write(&path, text).map_err(SaveError::Io)?;
    }
    Ok(layout)
}

/// A YAML value with the line it starts on.
#[derive(Debug)]
struct Node {
    value: Value,
    /// 1-based.
    line: usize,
}

#[derive(Debug)]
enum Value {
    Scalar(String, ScalarStyle),
    Sequence(Vec<Node>),
    Mapping(Vec<(Node, Node)>),
}

impl Node {
    fn error(&self, message: &str) -> String {
        format!("line {}: {message}", self.line)
    }

    /// The text of a scalar, which must be text to YAML, not a number, a boolean or null.
    fn text(&self, what: &str) -> Result<String, String> {
        let text = self.scalar(what)?;
        if let Value::Scalar(_, ScalarStyle::Plain) = self.value {
            if !plain_is_text(&text) {
                return Err(self.error(&format!(
                    "{what} {text} is not text to YAML; put it in double quotes: \"{text}\""
                )));
            }
        }
        Ok(text)
    }

    fn scalar(&self, what: &str) -> Result<String, String> {
        match &self.value {
            Value::Scalar(text, _) => Ok(text.clone()),
            _ => Err(self.error(&format!("{what} should be a single value"))),
        }
    }

    fn as_str(&self) -> &str {
        match &self.value {
            Value::Scalar(text, _) => text,
            _ => "",
        }
    }

    fn sequence(&self, what: &str) -> Result<&[Node], String> {
        match &self.value {
            Value::Sequence(items) => Ok(items),
            _ => Err(self.error(&format!("{what} should be a list"))),
        }
    }

    fn mapping(&self, what: &str) -> Result<&[(Node, Node)], String> {
        match &self.value {
            Value::Mapping(entries) => Ok(entries),
            _ => Err(self.error(&format!("{what} should be a set of keys and values"))),
        }
    }

    fn layer(&self) -> Result<Layer, String> {
        let mut name = None;
        let mut role = None;
        let mut boxes = None;
        for (key, value) in self.mapping("a layer")? {
            match key.as_str() {
                "name" => {
                    let text = value.text("layer name")?;
                    if text.trim().is_empty() {
                        return Err(value.error("a layer's name is empty"));
                    }
                    name = Some(text);
                }
                "role" => {
                    let word = value.scalar("role")?;
                    role = Some(
                        Role::ALL
                            .into_iter()
                            .find(|role| role.word() == word)
                            .ok_or_else(|| {
                                value.error(&format!(
                                    "role {word:?} is not model, business, storage or entry"
                                ))
                            })?,
                    );
                }
                "boxes" => {
                    boxes = Some(
                        value
                            .sequence("boxes")?
                            .iter()
                            .map(|path| {
                                let text = path.text("path")?;
                                if text.is_empty() {
                                    return Err(path.error("a path is empty"));
                                }
                                Ok(text)
                            })
                            .collect::<Result<Vec<_>, _>>()?,
                    );
                }
                other => return Err(key.error(&format!("unknown key {other:?} in a layer"))),
            }
        }
        Ok(Layer {
            name: name.ok_or_else(|| self.error("a layer has no name"))?,
            role,
            boxes: boxes.unwrap_or_default(),
        })
    }
}

/// Parses YAML text into nodes; `None` for a file with no document. Anchors, aliases and tags are not taken.
fn parse(text: &str) -> Result<Option<Node>, String> {
    let mut events = Parser::new_from_str(text).map(|result| {
        result.map_err(|error| format!("line {}: {}", error.marker().line(), error.info()))
    });
    let mut root = None;
    let mut documents = 0;
    while let Some(event) = events.next() {
        let (event, span) = event?;
        match event {
            Event::StreamStart | Event::StreamEnd | Event::DocumentEnd | Event::Nothing => {}
            Event::DocumentStart(_) => {
                documents += 1;
                if documents > 1 {
                    return Err(format!(
                        "line {}: the file should hold one document",
                        span.start.line()
                    ));
                }
            }
            event => root = Some(node(event, span, &mut events)?),
        }
    }
    Ok(root)
}

fn node<'a>(
    event: Event<'a>,
    span: Span,
    events: &mut impl Iterator<Item = Result<(Event<'a>, Span), String>>,
) -> Result<Node, String> {
    let line = span.start.line();
    let unsupported = |what: &str| Err(format!("line {line}: {what} are not supported"));
    let value = match event {
        Event::Scalar(_, _, anchor, _)
        | Event::SequenceStart(anchor, _)
        | Event::MappingStart(anchor, _)
            if anchor != 0 =>
        {
            return unsupported("anchors");
        }
        Event::Scalar(_, _, _, Some(_))
        | Event::SequenceStart(_, Some(_))
        | Event::MappingStart(_, Some(_)) => return unsupported("tags"),
        Event::Alias(_) => return unsupported("aliases"),
        Event::Scalar(text, style, _, None) => Value::Scalar(Cow::into_owned(text), style),
        Event::SequenceStart(..) => {
            let mut items = Vec::new();
            loop {
                let (event, span) = next(events, line)?;
                if matches!(event, Event::SequenceEnd) {
                    break;
                }
                items.push(node(event, span, events)?);
            }
            Value::Sequence(items)
        }
        Event::MappingStart(..) => {
            let mut entries: Vec<(Node, Node)> = Vec::new();
            loop {
                let (event, span) = next(events, line)?;
                if matches!(event, Event::MappingEnd) {
                    break;
                }
                let key = node(event, span, events)?;
                if !matches!(key.value, Value::Scalar(..)) {
                    return Err(key.error("a key should be a single word"));
                }
                if entries
                    .iter()
                    .any(|(seen, _)| seen.as_str() == key.as_str())
                {
                    return Err(key.error(&format!("{:?} is given twice", key.as_str())));
                }
                let (event, span) = next(events, line)?;
                let value = node(event, span, events)?;
                entries.push((key, value));
            }
            Value::Mapping(entries)
        }
        other => return Err(format!("line {line}: unexpected {other:?}")),
    };
    Ok(Node { value, line })
}

fn next<'a>(
    events: &mut impl Iterator<Item = Result<(Event<'a>, Span), String>>,
    line: usize,
) -> Result<(Event<'a>, Span), String> {
    events
        .next()
        .unwrap_or_else(|| Err(format!("line {line}: the file ends too early")))
}

/// Whether YAML reads an unquoted value as text. Values that YAML 1.2 or YAML 1.1 reads as null, a boolean, a number
/// or a date are not text, so that a folder named `no` or `1.10` is never read as something else.
fn plain_is_text(text: &str) -> bool {
    const WORDS: &[&str] = &[
        "~", "null", "Null", "NULL", "y", "Y", "yes", "Yes", "YES", "n", "N", "no", "No", "NO",
        "true", "True", "TRUE", "false", "False", "FALSE", "on", "On", "ON", "off", "Off", "OFF",
        ".inf", ".Inf", ".INF", "+.inf", "+.Inf", "+.INF", "-.inf", "-.Inf", "-.INF", ".nan",
        ".NaN", ".NAN",
    ];
    !(text.is_empty() || WORDS.contains(&text) || is_number(text) || is_date(text))
}

/// Whether `text` is an integer or a float in YAML 1.1 or 1.2, including `0x1f`, `0o17`, `0b101`, `1_000`, `1.10`,
/// `1e3` and the base 60 numbers of YAML 1.1, such as `1:30`.
fn is_number(text: &str) -> bool {
    let unsigned = text.strip_prefix(['+', '-']).unwrap_or(text);
    let digits = |s: &str, radix: u32| {
        !s.is_empty()
            && s.chars().all(|c| c == '_' || c.is_digit(radix))
            && s.chars().any(|c| c != '_')
    };
    for (prefix, radix) in [("0x", 16), ("0o", 8), ("0b", 2)] {
        if let Some(rest) = unsigned.strip_prefix(prefix) {
            return digits(rest, radix);
        }
    }
    if unsigned.contains(':') {
        let mut parts = unsigned.split(':');
        let first = parts.next().unwrap_or_default();
        return digits(first, 10)
            && parts.all(|part| {
                let whole = part.split_once('.').map_or(part, |(whole, _)| whole);
                digits(whole, 10)
            });
    }
    let (mantissa, exponent) = match unsigned.find(['e', 'E']) {
        Some(at) => (&unsigned[..at], Some(&unsigned[at + 1..])),
        None => (unsigned, None),
    };
    if let Some(exponent) = exponent {
        let exponent = exponent.strip_prefix(['+', '-']).unwrap_or(exponent);
        if !digits(exponent, 10) {
            return false;
        }
    }
    match mantissa.split_once('.') {
        None => digits(mantissa, 10),
        Some((whole, fraction)) => {
            (whole.is_empty() || digits(whole, 10))
                && (fraction.is_empty() || digits(fraction, 10))
                && !(whole.is_empty() && fraction.is_empty())
        }
    }
}

/// Whether `text` starts like a YAML 1.1 timestamp, `2024-01-31`.
fn is_date(text: &str) -> bool {
    let bytes = text.as_bytes();
    bytes.len() >= 8
        && bytes[..4].iter().all(u8::is_ascii_digit)
        && bytes[4] == b'-'
        && text[5..]
            .split(['-', 'T', 't', ' ', ':', '.', 'Z', '+'])
            .take(2)
            .all(|part| {
                !part.is_empty() && part.len() <= 2 && part.bytes().all(|b| b.is_ascii_digit())
            })
}

#[cfg(test)]
mod tests {
    use super::*;

    const EXAMPLE: &str = "version: 1
shape: rings
layers:
  - name: \"Model\"
    role: model
    boxes:
      - \"internal/domain\"
  - name: \"Business\"
    role: business
    boxes: []
  - name: \"Docs\"
    boxes:
      - \"docs\"
      - \".\"
";

    #[test]
    fn reads_and_writes_the_same_text() {
        let layout = Layout::from_yaml(EXAMPLE).unwrap();

        assert_eq!(layout.shape, Shape::Rings);
        assert_eq!(layout.layers[0].boxes, ["internal/domain"]);
        assert_eq!(layout.layers[2].role, None);
        assert_eq!(layout.to_yaml(), EXAMPLE);
    }

    #[test]
    fn the_default_has_four_layers_as_rings() {
        let layout = Layout::default();

        let names: Vec<_> = layout
            .layers
            .iter()
            .map(|layer| layer.name.as_str())
            .collect();
        assert_eq!(names, ["Model", "Business", "Storage", "Entry"]);
        assert_eq!(layout.layers[3].role, Some(Role::Entry));
        assert_eq!(Layout::from_yaml(&layout.to_yaml()).unwrap(), layout);
    }

    #[test]
    fn takes_hand_written_yaml() {
        let text = "# Our map\nversion: 1\nshape: top-down\nlayers:\n- name: HTTP\n  boxes: [api, 'cmd/x']\n";

        let layout = Layout::from_yaml(text).unwrap();

        assert_eq!(layout.shape, Shape::TopDown);
        assert_eq!(layout.layers[0].name, "HTTP");
        assert_eq!(layout.layers[0].boxes, ["api", "cmd/x"]);
    }

    #[test]
    fn quotes_what_yaml_would_not_read_as_text() {
        let layout = Layout {
            version: 1,
            shape: Shape::LeftRight,
            layers: vec![Layer {
                name: "no".to_owned(),
                role: None,
                boxes: vec![
                    "false".to_owned(),
                    "1.10".to_owned(),
                    "say \"hi\"\\".to_owned(),
                ],
            }],
        };

        let text = layout.to_yaml();

        assert!(text.contains("- \"1.10\"\n"), "{text}");
        assert_eq!(Layout::from_yaml(&text).unwrap(), layout);
    }

    #[test]
    fn a_value_that_is_not_text_is_an_error_naming_the_line() {
        for (value, line) in [
            ("false", 4),
            ("no", 4),
            ("1.10", 4),
            ("2024", 4),
            ("~", 4),
            ("0x1f", 4),
        ] {
            let text =
                format!("version: 1\nshape: rings\nlayers:\n  - name: {value}\n    boxes: []\n");
            let error = Layout::from_yaml(&text).unwrap_err();
            assert!(
                error.starts_with(&format!("line {line}:")),
                "{value}: {error}"
            );
            assert!(error.contains("double quotes"), "{value}: {error}");
        }
        let text = "version: 1\nshape: rings\nlayers:\n  - name: \"A\"\n    boxes:\n      - src\n      - 2024-01-31\n";
        let error = Layout::from_yaml(text).unwrap_err();
        assert!(error.starts_with("line 7:"), "{error}");
    }

    #[test]
    fn plain_words_that_are_text() {
        for text in [
            "internal/store",
            "v1",
            "1a",
            "README.md",
            ".",
            "e5",
            "-",
            "1.2.3",
            "2024-x",
        ] {
            assert!(plain_is_text(text), "{text}");
        }
        for text in [
            "1",
            "-1",
            "1_000",
            "1.5e3",
            ".5",
            "1:30",
            "0b101",
            "0o17",
            ".inf",
            "Yes",
            "2024-01-31",
        ] {
            assert!(!plain_is_text(text), "{text}");
        }
    }

    #[test]
    fn merge_conflicts_are_an_error() {
        let text = "version: 1\nshape: rings\nlayers:\n<<<<<<< HEAD\n  - name: \"A\"\n=======\n  - name: \"B\"\n>>>>>>> other\n";

        let error = Layout::from_yaml(text).unwrap_err();

        assert!(error.starts_with("line 4: "), "{error}");
        assert!(error.contains("merge conflict"), "{error}");
    }

    #[test]
    fn other_mistakes_are_errors() {
        for text in [
            "",
            "version: 2\nshape: rings\nlayers: []\n",
            "version: 1\nshape: circles\nlayers: []\n",
            "version: 1\nshape: rings\nlayers:\n  - name: \"A\"\n    role: core\n",
            "version: 1\nshape: rings\n",
            "version: 1\nshape: rings\nlayers: []\ncolor: red\n",
            "version: 1\nversion: 1\nshape: rings\nlayers: []\n",
            "version: 1\nshape: rings\nlayers:\n  - boxes: []\n",
            "version: 1\nshape: &a rings\nlayers: []\n",
        ] {
            assert!(Layout::from_yaml(text).is_err(), "{text}");
        }
    }

    #[test]
    fn tidy_keeps_the_first_place_of_existing_boxes() {
        let mut layout = Layout::default();
        layout.layers[0].boxes = vec!["a".into(), "gone".into(), "b".into()];
        layout.layers[1].boxes = vec!["a".into(), "c".into()];

        layout.tidy(|path| path != "gone");

        assert_eq!(layout.layers[0].boxes, ["a", "b"]);
        assert_eq!(layout.layers[1].boxes, ["c"]);
    }

    #[test]
    fn reading_without_a_file_gives_the_default() {
        let tmp = tempfile::tempdir().unwrap();

        let read = read(tmp.path());

        assert_eq!(read.layout, Some(Layout::default()));
        assert!(read.error.is_none());
        assert!(!tmp.path().join(FILE).exists());
    }

    #[test]
    fn saving_writes_only_a_change() {
        let tmp = tempfile::tempdir().unwrap();
        let mut layout = Layout::default();
        layout.layers[2].boxes = vec!["store".into(), "store".into(), "gone".into()];

        let saved = save(tmp.path(), layout.clone(), |path| path != "gone").unwrap();
        let file = tmp.path().join(FILE);
        let first = std::fs::metadata(&file).unwrap().modified().unwrap();
        std::thread::sleep(std::time::Duration::from_millis(20));
        save(tmp.path(), layout, |path| path != "gone").unwrap();

        assert_eq!(saved.layers[2].boxes, ["store"]);
        assert_eq!(std::fs::metadata(&file).unwrap().modified().unwrap(), first);
        assert_eq!(read(tmp.path()).layout, Some(saved));
    }

    #[test]
    fn never_overwrites_a_file_it_cannot_read() {
        let tmp = tempfile::tempdir().unwrap();
        let file = tmp.path().join(FILE);
        std::fs::write(&file, "<<<<<<< HEAD\n").unwrap();

        let read = read(tmp.path());
        let saved = save(tmp.path(), Layout::default(), |_| true);

        assert!(read.layout.is_none());
        assert!(read.error.unwrap().starts_with(".vugent.yaml: line "));
        assert!(matches!(saved, Err(SaveError::Unreadable(_))));
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "<<<<<<< HEAD\n");
    }

    #[test]
    fn json_uses_the_same_words() {
        let json = serde_json::to_value(Layout::default()).unwrap();

        assert_eq!(json["shape"], "rings");
        assert_eq!(json["layers"][0]["role"], "model");
        let layout: Layout = serde_json::from_value(serde_json::json!({
            "version": 1,
            "shape": "left-right",
            "layers": [{ "name": "X", "boxes": ["a"] }],
        }))
        .unwrap();
        assert_eq!(layout.layers[0].role, None);
    }
}
