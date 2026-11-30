//! Tiny, deterministic expression language for prefab templates.
//!
//! A JSON string that starts with `=` is an expression: `"=w / 2"`,
//! `"=[x, h / 2 + 0.3, z]"`, `"=pick(i, 'red', 'blue')"`. Values are
//! numbers, strings and arrays; arithmetic on arrays works element-wise.
//! There are no side effects, loops or I/O, and `rand` is seeded, so the
//! same document always expands to the same nodes.

use std::collections::BTreeMap;

use serde_json::Value;

use crate::SplitMix64;

/// A value inside an expression.
#[derive(Debug, Clone, PartialEq)]
pub enum Val {
    Num(f64),
    Str(String),
    Arr(Vec<Val>),
}

impl Val {
    pub fn from_json(v: &Value) -> Option<Val> {
        Some(match v {
            Value::Number(n) => Val::Num(n.as_f64()?),
            Value::String(s) => Val::Str(s.clone()),
            Value::Bool(b) => Val::Num(if *b { 1.0 } else { 0.0 }),
            Value::Array(a) => Val::Arr(a.iter().map(Val::from_json).collect::<Option<_>>()?),
            _ => return None,
        })
    }

    pub fn to_json(&self) -> Value {
        match self {
            Val::Num(n) => num_json(*n),
            Val::Str(s) => Value::String(s.clone()),
            Val::Arr(a) => Value::Array(a.iter().map(Val::to_json).collect()),
        }
    }

    fn num(&self, what: &str) -> Result<f64, String> {
        match self {
            Val::Num(n) => Ok(*n),
            _ => Err(format!("{what} needs a number, got {}", self.kind())),
        }
    }

    fn kind(&self) -> &'static str {
        match self {
            Val::Num(_) => "a number",
            Val::Str(_) => "a string",
            Val::Arr(_) => "an array",
        }
    }

    fn truthy(&self) -> bool {
        match self {
            Val::Num(n) => *n != 0.0,
            Val::Str(s) => !s.is_empty(),
            Val::Arr(a) => !a.is_empty(),
        }
    }
}

/// Numbers that are whole stay integers in JSON (so `"=n"` can feed a
/// `count`), everything else is a float rounded to 6 decimals to keep
/// expansion output short and stable.
fn num_json(n: f64) -> Value {
    if n.is_finite() && n.fract() == 0.0 && n.abs() < 9.0e15 {
        Value::from(n as i64)
    } else {
        let r = (n * 1e6).round() / 1e6;
        serde_json::Number::from_f64(r).map_or(Value::Null, Value::Number)
    }
}

fn fmt_num(n: f64) -> String {
    match num_json(n) {
        Value::Number(x) => x.to_string(),
        _ => "NaN".into(),
    }
}

/// Variables visible to an expression, plus the seed for `rand`.
#[derive(Debug, Clone, Default)]
pub struct Env {
    pub vars: BTreeMap<String, Val>,
    /// Seed for `rand(k)`: mixed from the scene seed and the copy's id.
    pub seed: u64,
}

impl Env {
    pub fn set(&mut self, name: &str, v: Val) {
        self.vars.insert(name.to_string(), v);
    }
}

/// Built-in functions (for error messages and suggestions).
pub const FUNCTIONS: [&str; 17] = [
    "floor", "ceil", "round", "abs", "sqrt", "pow", "min", "max", "clamp", "lerp", "sin", "cos",
    "pick", "if", "len", "rand", "str",
];

/// Evaluate expression text (without the leading `=`).
pub fn eval(src: &str, env: &Env) -> Result<Val, String> {
    let toks = lex(src)?;
    let mut p = Parser {
        toks: &toks,
        pos: 0,
        env,
    };
    let v = p.expr()?;
    if p.pos != toks.len() {
        return Err(format!("unexpected `{}`", toks[p.pos].text()));
    }
    Ok(v)
}

/// Identifiers an expression reads (for "unknown name" suggestions).
pub fn idents(src: &str) -> Vec<String> {
    lex(src)
        .map(|t| {
            t.iter()
                .enumerate()
                .filter_map(|(i, tok)| match tok {
                    Tok::Ident(s) if !matches!(t.get(i + 1), Some(Tok::Op('('))) => Some(s.clone()),
                    _ => None,
                })
                .collect()
        })
        .unwrap_or_default()
}

#[derive(Debug, Clone, PartialEq)]
enum Tok {
    Num(f64),
    Str(String),
    Ident(String),
    Op(char),
    /// Two-character operators: `<=`, `>=`, `==`, `!=`, `&&`, `||`.
    Op2(&'static str),
}

impl Tok {
    fn text(&self) -> String {
        match self {
            Tok::Num(n) => fmt_num(*n),
            Tok::Str(s) => format!("'{s}'"),
            Tok::Ident(s) => s.clone(),
            Tok::Op(c) => c.to_string(),
            Tok::Op2(s) => s.to_string(),
        }
    }
}

fn lex(src: &str) -> Result<Vec<Tok>, String> {
    let b: Vec<char> = src.chars().collect();
    let mut out = Vec::new();
    let mut i = 0;
    while i < b.len() {
        let c = b[i];
        if c.is_whitespace() {
            i += 1;
        } else if c.is_ascii_digit() || (c == '.' && b.get(i + 1).is_some_and(char::is_ascii_digit))
        {
            let start = i;
            while i < b.len() && (b[i].is_ascii_digit() || b[i] == '.') {
                i += 1;
            }
            if i < b.len() && (b[i] == 'e' || b[i] == 'E') {
                i += 1;
                if i < b.len() && (b[i] == '-' || b[i] == '+') {
                    i += 1;
                }
                while i < b.len() && b[i].is_ascii_digit() {
                    i += 1;
                }
            }
            let s: String = b[start..i].iter().collect();
            out.push(Tok::Num(
                s.parse().map_err(|_| format!("bad number `{s}`"))?,
            ));
        } else if c.is_ascii_alphabetic() || c == '_' {
            let start = i;
            while i < b.len() && (b[i].is_ascii_alphanumeric() || b[i] == '_') {
                i += 1;
            }
            out.push(Tok::Ident(b[start..i].iter().collect()));
        } else if c == '\'' {
            let start = i + 1;
            i += 1;
            while i < b.len() && b[i] != '\'' {
                i += 1;
            }
            if i >= b.len() {
                return Err("unterminated string (strings use single quotes)".into());
            }
            out.push(Tok::Str(b[start..i].iter().collect()));
            i += 1;
        } else {
            let two: String = b[i..(i + 2).min(b.len())].iter().collect();
            let op2 = ["<=", ">=", "==", "!=", "&&", "||"]
                .into_iter()
                .find(|o| *o == two);
            if let Some(o) = op2 {
                out.push(Tok::Op2(o));
                i += 2;
            } else if "+-*/%()[],<>!".contains(c) {
                out.push(Tok::Op(c));
                i += 1;
            } else {
                return Err(format!("unexpected character `{c}`"));
            }
        }
    }
    Ok(out)
}

struct Parser<'a> {
    toks: &'a [Tok],
    pos: usize,
    env: &'a Env,
}

impl Parser<'_> {
    fn peek(&self) -> Option<&Tok> {
        self.toks.get(self.pos)
    }

    fn eat(&mut self, t: &Tok) -> bool {
        if self.peek() == Some(t) {
            self.pos += 1;
            true
        } else {
            false
        }
    }

    fn expect(&mut self, c: char) -> Result<(), String> {
        if self.eat(&Tok::Op(c)) {
            Ok(())
        } else {
            Err(match self.peek() {
                Some(t) => format!("expected `{c}`, found `{}`", t.text()),
                None => format!("expected `{c}` at the end"),
            })
        }
    }

    fn expr(&mut self) -> Result<Val, String> {
        let mut l = self.and()?;
        while self.eat(&Tok::Op2("||")) {
            let r = self.and()?;
            l = Val::Num(f64::from(u8::from(l.truthy() || r.truthy())));
        }
        Ok(l)
    }

    fn and(&mut self) -> Result<Val, String> {
        let mut l = self.cmp()?;
        while self.eat(&Tok::Op2("&&")) {
            let r = self.cmp()?;
            l = Val::Num(f64::from(u8::from(l.truthy() && r.truthy())));
        }
        Ok(l)
    }

    fn cmp(&mut self) -> Result<Val, String> {
        let l = self.add()?;
        let op = match self.peek() {
            Some(Tok::Op('<')) => "<",
            Some(Tok::Op('>')) => ">",
            Some(Tok::Op2(o)) if ["<=", ">=", "==", "!="].contains(o) => o,
            _ => return Ok(l),
        };
        self.pos += 1;
        let r = self.add()?;
        let res = match op {
            "==" => l == r,
            "!=" => l != r,
            _ => {
                let (a, b) = (l.num(op)?, r.num(op)?);
                match op {
                    "<" => a < b,
                    ">" => a > b,
                    "<=" => a <= b,
                    _ => a >= b,
                }
            }
        };
        Ok(Val::Num(f64::from(u8::from(res))))
    }

    fn add(&mut self) -> Result<Val, String> {
        let mut l = self.mul()?;
        loop {
            let op = match self.peek() {
                Some(Tok::Op(c @ ('+' | '-'))) => *c,
                _ => return Ok(l),
            };
            self.pos += 1;
            let r = self.mul()?;
            l = binary(op, l, r)?;
        }
    }

    fn mul(&mut self) -> Result<Val, String> {
        let mut l = self.unary()?;
        loop {
            let op = match self.peek() {
                Some(Tok::Op(c @ ('*' | '/' | '%'))) => *c,
                _ => return Ok(l),
            };
            self.pos += 1;
            let r = self.unary()?;
            l = binary(op, l, r)?;
        }
    }

    fn unary(&mut self) -> Result<Val, String> {
        if self.eat(&Tok::Op('-')) {
            let v = self.unary()?;
            return map_num(&v, &|x| -x);
        }
        if self.eat(&Tok::Op('!')) {
            let v = self.unary()?;
            return Ok(Val::Num(f64::from(u8::from(!v.truthy()))));
        }
        self.atom()
    }

    fn atom(&mut self) -> Result<Val, String> {
        let Some(t) = self.peek().cloned() else {
            return Err("expression ends early".into());
        };
        self.pos += 1;
        match t {
            Tok::Num(n) => Ok(Val::Num(n)),
            Tok::Str(s) => Ok(Val::Str(s)),
            Tok::Op('(') => {
                let v = self.expr()?;
                self.expect(')')?;
                Ok(v)
            }
            Tok::Op('[') => {
                let mut items = Vec::new();
                if !self.eat(&Tok::Op(']')) {
                    loop {
                        items.push(self.expr()?);
                        if self.eat(&Tok::Op(']')) {
                            break;
                        }
                        self.expect(',')?;
                    }
                }
                Ok(Val::Arr(items))
            }
            Tok::Ident(name) => {
                if self.eat(&Tok::Op('(')) {
                    let mut args = Vec::new();
                    if !self.eat(&Tok::Op(')')) {
                        loop {
                            args.push(self.expr()?);
                            if self.eat(&Tok::Op(')')) {
                                break;
                            }
                            self.expect(',')?;
                        }
                    }
                    call(&name, args, self.env)
                } else if let Some(v) = self.env.vars.get(&name) {
                    let mut v = v.clone();
                    // Indexing: `lanes[i]`.
                    while self.eat(&Tok::Op('[')) {
                        let k = self.expr()?.num("an index")?;
                        self.expect(']')?;
                        v = match v {
                            Val::Arr(a) if !a.is_empty() => {
                                a[(k.floor() as i64).rem_euclid(a.len() as i64) as usize].clone()
                            }
                            other => return Err(format!("cannot index {}", other.kind())),
                        };
                    }
                    Ok(v)
                } else {
                    Err(format!("unknown name `{name}`"))
                }
            }
            other => Err(format!("unexpected `{}`", other.text())),
        }
    }
}

fn map_num(v: &Val, f: &dyn Fn(f64) -> f64) -> Result<Val, String> {
    match v {
        Val::Num(n) => Ok(Val::Num(f(*n))),
        Val::Arr(a) => Ok(Val::Arr(
            a.iter().map(|x| map_num(x, f)).collect::<Result<_, _>>()?,
        )),
        Val::Str(_) => Err("arithmetic needs numbers, got a string".into()),
    }
}

fn binary(op: char, l: Val, r: Val) -> Result<Val, String> {
    match (l, r) {
        (Val::Num(a), Val::Num(b)) => Ok(Val::Num(match op {
            '+' => a + b,
            '-' => a - b,
            '*' => a * b,
            '/' => {
                if b == 0.0 {
                    return Err("division by zero".into());
                }
                a / b
            }
            _ => {
                if b == 0.0 {
                    return Err("modulo by zero".into());
                }
                a.rem_euclid(b)
            }
        })),
        (Val::Str(a), b) if op == '+' => Ok(Val::Str(a + &to_str(&b))),
        (a, Val::Str(b)) if op == '+' => Ok(Val::Str(to_str(&a) + &b)),
        (Val::Arr(a), Val::Arr(b)) => {
            if a.len() != b.len() {
                return Err(format!(
                    "element-wise `{op}` needs arrays of the same length ({} vs {})",
                    a.len(),
                    b.len()
                ));
            }
            Ok(Val::Arr(
                a.into_iter()
                    .zip(b)
                    .map(|(x, y)| binary(op, x, y))
                    .collect::<Result<_, _>>()?,
            ))
        }
        (Val::Arr(a), b @ Val::Num(_)) => Ok(Val::Arr(
            a.into_iter()
                .map(|x| binary(op, x, b.clone()))
                .collect::<Result<_, _>>()?,
        )),
        (a @ Val::Num(_), Val::Arr(b)) => Ok(Val::Arr(
            b.into_iter()
                .map(|y| binary(op, a.clone(), y))
                .collect::<Result<_, _>>()?,
        )),
        (a, b) => Err(format!(
            "cannot apply `{op}` to {} and {}",
            a.kind(),
            b.kind()
        )),
    }
}

fn to_str(v: &Val) -> String {
    match v {
        Val::Num(n) => fmt_num(*n),
        Val::Str(s) => s.clone(),
        Val::Arr(a) => a.iter().map(to_str).collect::<Vec<_>>().join(","),
    }
}

fn arity(name: &str, args: &[Val], n: usize) -> Result<(), String> {
    if args.len() == n {
        Ok(())
    } else {
        Err(format!(
            "`{name}` takes {n} argument(s), got {}",
            args.len()
        ))
    }
}

fn call(name: &str, args: Vec<Val>, env: &Env) -> Result<Val, String> {
    let unary = |f: fn(f64) -> f64| -> Result<Val, String> {
        arity(name, &args, 1)?;
        map_num(&args[0], &f)
    };
    match name {
        "floor" => unary(f64::floor),
        "ceil" => unary(f64::ceil),
        "round" => unary(f64::round),
        "abs" => unary(f64::abs),
        "sqrt" => unary(|x| x.max(0.0).sqrt()),
        "sin" => unary(|d| d.to_radians().sin()),
        "cos" => unary(|d| d.to_radians().cos()),
        "pow" => {
            arity(name, &args, 2)?;
            Ok(Val::Num(args[0].num("pow")?.powf(args[1].num("pow")?)))
        }
        "min" | "max" => {
            if args.is_empty() {
                return Err(format!("`{name}` needs at least one argument"));
            }
            let mut acc = args[0].num(name)?;
            for a in &args[1..] {
                let x = a.num(name)?;
                acc = if name == "min" {
                    acc.min(x)
                } else {
                    acc.max(x)
                };
            }
            Ok(Val::Num(acc))
        }
        "clamp" => {
            arity(name, &args, 3)?;
            let (x, lo, hi) = (args[0].num(name)?, args[1].num(name)?, args[2].num(name)?);
            Ok(Val::Num(x.max(lo).min(hi)))
        }
        "lerp" => {
            arity(name, &args, 3)?;
            let k = args[2].num(name)?;
            binary(
                '+',
                args[0].clone(),
                binary(
                    '*',
                    binary('-', args[1].clone(), args[0].clone())?,
                    Val::Num(k),
                )?,
            )
        }
        "pick" => {
            if args.len() < 2 {
                return Err("`pick(i, a, b, ...)` needs an index and at least one choice".into());
            }
            let k = args[0].num("pick")?.floor() as i64;
            let n = (args.len() - 1) as i64;
            Ok(args[1 + k.rem_euclid(n) as usize].clone())
        }
        "if" => {
            arity(name, &args, 3)?;
            let mut it = args.into_iter();
            let c = it.next().expect("arity");
            let (a, b) = (it.next().expect("arity"), it.next().expect("arity"));
            Ok(if c.truthy() { a } else { b })
        }
        "len" => {
            arity(name, &args, 1)?;
            match &args[0] {
                Val::Arr(a) => Ok(Val::Num(a.len() as f64)),
                Val::Str(s) => Ok(Val::Num(s.chars().count() as f64)),
                Val::Num(_) => Err("`len` needs an array or a string".into()),
            }
        }
        "str" => {
            arity(name, &args, 1)?;
            Ok(Val::Str(to_str(&args[0])))
        }
        "rand" => {
            // rand() / rand(k): uniform in [0, 1); rand(lo, hi) / rand(lo, hi, k).
            let (lo, hi, k) = match args.len() {
                0 => (0.0, 1.0, 0.0),
                1 => (0.0, 1.0, args[0].num("rand")?),
                2 => (args[0].num("rand")?, args[1].num("rand")?, 0.0),
                3 => (
                    args[0].num("rand")?,
                    args[1].num("rand")?,
                    args[2].num("rand")?,
                ),
                _ => return Err("`rand` takes at most 3 arguments".into()),
            };
            let mut rng = SplitMix64(env.seed ^ (k.to_bits().wrapping_mul(0x9E37_79B9_7F4A_7C15)));
            rng.next_u64();
            let u = (rng.next_u64() >> 11) as f64 / (1u64 << 53) as f64;
            Ok(Val::Num(lo + (hi - lo) * u))
        }
        _ => Err(format!("unknown function `{name}`")),
    }
}

/// FNV-1a, used to mix a copy's id into its `rand` seed.
pub fn hash_str(seed: u64, s: &str) -> u64 {
    let mut h = 0xcbf2_9ce4_8422_2325u64 ^ seed;
    for b in s.bytes() {
        h ^= u64::from(b);
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    h
}

#[cfg(test)]
mod tests {
    use super::*;

    fn env() -> Env {
        let mut e = Env::default();
        e.set("w", Val::Num(12.0));
        e.set("h", Val::Num(15.0));
        e.set("i", Val::Num(3.0));
        e.set("lanes", Val::Arr(vec![Val::Num(-2.4), Val::Num(2.4)]));
        e.set("color", Val::Str("#ff0000".into()));
        e
    }

    fn ev(s: &str) -> Value {
        eval(s, &env()).unwrap().to_json()
    }

    #[test]
    fn arithmetic_precedence_and_arrays() {
        assert_eq!(ev("1 + 2 * 3"), Value::from(7));
        assert_eq!(ev("(1 + 2) * 3"), Value::from(9));
        assert_eq!(ev("-w / 4 + 1"), Value::from(-2));
        assert_eq!(ev("7 % 4"), Value::from(3));
        assert_eq!(ev("[w, h / 2 + 0.3, 0]"), serde_json::json!([12, 7.8, 0]));
        assert_eq!(
            ev("[1, 2, 3] * 2 + [0, 0, 1]"),
            serde_json::json!([2, 4, 7])
        );
        assert_eq!(ev("floor((h - 3) / 3.6)"), Value::from(3));
    }

    #[test]
    fn strings_functions_and_indexing() {
        assert_eq!(ev("color"), Value::from("#ff0000"));
        assert_eq!(ev("'car_' + i"), Value::from("car_3"));
        assert_eq!(ev("pick(i, 'a', 'b')"), Value::from("b"));
        assert_eq!(ev("lanes[i]"), Value::from(2.4));
        assert_eq!(ev("if(i > 2 && w == 12, 1, 0)"), Value::from(1));
        assert_eq!(ev("max(1, w, 3)"), Value::from(12));
        assert_eq!(ev("clamp(w, 0, 10)"), Value::from(10));
        assert_eq!(
            ev("lerp([0, 0], [10, 20], 0.5)"),
            serde_json::json!([5, 10])
        );
        assert_eq!(ev("round(cos(180))"), Value::from(-1));
    }

    #[test]
    fn rand_is_seeded_and_bounded() {
        let mut e = env();
        e.seed = 42;
        let a = eval("rand(1)", &e).unwrap();
        assert_eq!(a, eval("rand(1)", &e).unwrap());
        assert_ne!(a, eval("rand(2)", &e).unwrap());
        for k in 0..50 {
            let Val::Num(x) = eval(&format!("rand(5, 6, {k})"), &e).unwrap() else {
                panic!()
            };
            assert!((5.0..6.0).contains(&x));
        }
    }

    #[test]
    fn errors_explain_themselves() {
        let e = env();
        assert_eq!(eval("wdth", &e).unwrap_err(), "unknown name `wdth`");
        assert!(eval("1 +", &e).unwrap_err().contains("ends early"));
        assert!(eval("1 / 0", &e).unwrap_err().contains("division"));
        assert!(eval("frob(1)", &e)
            .unwrap_err()
            .contains("unknown function"));
        assert!(eval("'a", &e).unwrap_err().contains("unterminated"));
        assert_eq!(idents("w * floor(h) + foo"), vec!["w", "h", "foo"]);
    }
}
