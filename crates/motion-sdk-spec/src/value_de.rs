//! A `serde_json::Value` deserializer that reads structs from objects only.
//!
//! `serde_json`'s own `&Value` deserializer also accepts a struct written as a
//! JSON array (`[1, 2]` for `{"a": 1, "b": 2}`), which instantiates every
//! derived struct's sequence visitor: tens of kilobytes in the wasm player
//! for a form no scene uses. Here a struct must be an object, and everything
//! else behaves like `serde_json`.

use serde::de::{
    self, DeserializeSeed, Deserializer, EnumAccess, IntoDeserializer, MapAccess, SeqAccess,
    VariantAccess, Visitor,
};
use serde_json::{Error, Map, Value};

/// Deserialize `T` from a value, structs from objects only.
pub fn from_value<'de, T: de::Deserialize<'de>>(value: &'de Value) -> Result<T, Error> {
    T::deserialize(Objects(value))
}

#[derive(Clone, Copy)]
pub struct Objects<'de>(pub &'de Value);

fn unexpected(v: &Value) -> de::Unexpected<'_> {
    match v {
        Value::Null => de::Unexpected::Unit,
        Value::Bool(b) => de::Unexpected::Bool(*b),
        Value::Number(_) => de::Unexpected::Other("number"),
        Value::String(s) => de::Unexpected::Str(s),
        Value::Array(_) => de::Unexpected::Seq,
        Value::Object(_) => de::Unexpected::Map,
    }
}

impl<'de> Deserializer<'de> for Objects<'de> {
    type Error = Error;

    fn deserialize_any<V: Visitor<'de>>(self, visitor: V) -> Result<V::Value, Error> {
        match self.0 {
            Value::Null => visitor.visit_unit(),
            Value::Bool(b) => visitor.visit_bool(*b),
            Value::Number(n) => n.deserialize_any(visitor),
            Value::String(s) => visitor.visit_borrowed_str(s),
            Value::Array(a) => visitor.visit_seq(Seq(a.iter())),
            Value::Object(m) => visitor.visit_map(Fields::new(m)),
        }
    }

    fn deserialize_option<V: Visitor<'de>>(self, visitor: V) -> Result<V::Value, Error> {
        match self.0 {
            Value::Null => visitor.visit_none(),
            _ => visitor.visit_some(self),
        }
    }

    fn deserialize_newtype_struct<V: Visitor<'de>>(
        self,
        _name: &'static str,
        visitor: V,
    ) -> Result<V::Value, Error> {
        visitor.visit_newtype_struct(self)
    }

    fn deserialize_struct<V: Visitor<'de>>(
        self,
        _name: &'static str,
        _fields: &'static [&'static str],
        visitor: V,
    ) -> Result<V::Value, Error> {
        match self.0 {
            Value::Object(m) => visitor.visit_map(Fields::new(m)),
            v => Err(de::Error::invalid_type(unexpected(v), &visitor)),
        }
    }

    fn deserialize_enum<V: Visitor<'de>>(
        self,
        _name: &'static str,
        _variants: &'static [&'static str],
        visitor: V,
    ) -> Result<V::Value, Error> {
        match self.0 {
            Value::String(s) => visitor.visit_enum(s.as_str().into_deserializer()),
            Value::Object(m) if m.len() == 1 => {
                let (k, v) = m.iter().next().unwrap();
                visitor.visit_enum(Variant(k, v))
            }
            Value::Object(_) => Err(de::Error::invalid_value(
                de::Unexpected::Map,
                &"a map with a single key",
            )),
            v => Err(de::Error::invalid_type(unexpected(v), &"string or map")),
        }
    }

    // Ignored values are never walked: the derived `IgnoredAny` visitor would
    // otherwise pull in a recursive reader for every kind of value.
    fn deserialize_ignored_any<V: Visitor<'de>>(self, visitor: V) -> Result<V::Value, Error> {
        visitor.visit_unit()
    }

    serde::forward_to_deserialize_any! {
        bool i8 i16 i32 i64 i128 u8 u16 u32 u64 u128 f32 f64 char str string
        bytes byte_buf unit unit_struct seq tuple tuple_struct map identifier
    }
}

struct Seq<'de>(std::slice::Iter<'de, Value>);

impl<'de> SeqAccess<'de> for Seq<'de> {
    type Error = Error;

    fn next_element_seed<T: DeserializeSeed<'de>>(
        &mut self,
        seed: T,
    ) -> Result<Option<T::Value>, Error> {
        self.0
            .next()
            .map(|v| seed.deserialize(Objects(v)))
            .transpose()
    }

    fn size_hint(&self) -> Option<usize> {
        Some(self.0.len())
    }
}

struct Fields<'de> {
    iter: serde_json::map::Iter<'de>,
    value: Option<&'de Value>,
}

impl<'de> Fields<'de> {
    fn new(m: &'de Map<String, Value>) -> Self {
        Self {
            iter: m.iter(),
            value: None,
        }
    }
}

impl<'de> MapAccess<'de> for Fields<'de> {
    type Error = Error;

    fn next_key_seed<K: DeserializeSeed<'de>>(
        &mut self,
        seed: K,
    ) -> Result<Option<K::Value>, Error> {
        match self.iter.next() {
            Some((k, v)) => {
                self.value = Some(v);
                seed.deserialize(Key(k)).map(Some)
            }
            None => Ok(None),
        }
    }

    fn next_value_seed<V: DeserializeSeed<'de>>(&mut self, seed: V) -> Result<V::Value, Error> {
        let v = self
            .value
            .take()
            .ok_or_else(|| <Error as de::Error>::custom("value is missing"))?;
        seed.deserialize(Objects(v))
    }

    fn size_hint(&self) -> Option<usize> {
        Some(self.iter.len())
    }
}

/// An object key: a string, also readable as a number for integer-keyed maps.
struct Key<'de>(&'de str);

impl<'de> Deserializer<'de> for Key<'de> {
    type Error = Error;

    fn deserialize_any<V: Visitor<'de>>(self, visitor: V) -> Result<V::Value, Error> {
        visitor.visit_borrowed_str(self.0)
    }

    fn deserialize_i64<V: Visitor<'de>>(self, visitor: V) -> Result<V::Value, Error> {
        match self.0.parse() {
            Ok(n) => visitor.visit_i64(n),
            Err(_) => visitor.visit_borrowed_str(self.0),
        }
    }

    fn deserialize_u64<V: Visitor<'de>>(self, visitor: V) -> Result<V::Value, Error> {
        match self.0.parse() {
            Ok(n) => visitor.visit_u64(n),
            Err(_) => visitor.visit_borrowed_str(self.0),
        }
    }

    fn deserialize_i32<V: Visitor<'de>>(self, visitor: V) -> Result<V::Value, Error> {
        self.deserialize_i64(visitor)
    }

    fn deserialize_u32<V: Visitor<'de>>(self, visitor: V) -> Result<V::Value, Error> {
        self.deserialize_u64(visitor)
    }

    fn deserialize_u16<V: Visitor<'de>>(self, visitor: V) -> Result<V::Value, Error> {
        self.deserialize_u64(visitor)
    }

    fn deserialize_u8<V: Visitor<'de>>(self, visitor: V) -> Result<V::Value, Error> {
        self.deserialize_u64(visitor)
    }

    serde::forward_to_deserialize_any! {
        bool i8 i16 i128 u128 f32 f64 char str string
        bytes byte_buf option unit unit_struct newtype_struct seq tuple
        tuple_struct map struct enum identifier ignored_any
    }
}

struct Variant<'de>(&'de str, &'de Value);

impl<'de> EnumAccess<'de> for Variant<'de> {
    type Error = Error;
    type Variant = Objects<'de>;

    fn variant_seed<V: DeserializeSeed<'de>>(
        self,
        seed: V,
    ) -> Result<(V::Value, Self::Variant), Error> {
        Ok((seed.deserialize(Key(self.0))?, Objects(self.1)))
    }
}

impl<'de> VariantAccess<'de> for Objects<'de> {
    type Error = Error;

    fn unit_variant(self) -> Result<(), Error> {
        match self.0 {
            Value::Null => Ok(()),
            v => Err(de::Error::invalid_type(unexpected(v), &"unit variant")),
        }
    }

    fn newtype_variant_seed<T: DeserializeSeed<'de>>(self, seed: T) -> Result<T::Value, Error> {
        seed.deserialize(self)
    }

    fn tuple_variant<V: Visitor<'de>>(self, _len: usize, visitor: V) -> Result<V::Value, Error> {
        match self.0 {
            Value::Array(a) => visitor.visit_seq(Seq(a.iter())),
            v => Err(de::Error::invalid_type(unexpected(v), &"tuple variant")),
        }
    }

    fn struct_variant<V: Visitor<'de>>(
        self,
        _fields: &'static [&'static str],
        visitor: V,
    ) -> Result<V::Value, Error> {
        match self.0 {
            Value::Object(m) => visitor.visit_map(Fields::new(m)),
            v => Err(de::Error::invalid_type(unexpected(v), &"struct variant")),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;
    use serde_json::json;

    #[derive(Debug, PartialEq, Deserialize)]
    struct S {
        a: f32,
        #[serde(default)]
        b: Option<String>,
    }

    #[derive(Debug, PartialEq, Deserialize)]
    #[serde(rename_all = "snake_case")]
    enum E {
        Unit,
        New(f32),
        Tuple(u8, u8),
        Strukt { x: i32 },
    }

    #[test]
    fn structs_enums_and_options() {
        let v = json!({"a": 1, "b": "x"});
        assert_eq!(
            from_value::<S>(&v).unwrap(),
            S {
                a: 1.0,
                b: Some("x".into())
            }
        );
        assert!(
            from_value::<S>(&json!([1, "x"])).is_err(),
            "no struct-as-array"
        );
        let es = json!(["unit", {"new": 2.5}, {"tuple": [1, 2]}, {"strukt": {"x": -3}}]);
        assert_eq!(
            from_value::<Vec<E>>(&es).unwrap(),
            [E::Unit, E::New(2.5), E::Tuple(1, 2), E::Strukt { x: -3 }]
        );
        assert!(from_value::<E>(&json!({"unit": null, "new": 1})).is_err());
        let m: std::collections::BTreeMap<u32, Option<u8>> =
            from_value(&json!({"1": 2, "7": null})).unwrap();
        assert_eq!(m.get(&1), Some(&Some(2)));
        assert_eq!(m.get(&7), Some(&None));
    }

    #[test]
    fn errors_name_the_problem() {
        let e = from_value::<S>(&json!({"a": "no"}))
            .unwrap_err()
            .to_string();
        assert!(e.contains("invalid type"), "{e}");
        let e = from_value::<S>(&json!({"b": "x"})).unwrap_err().to_string();
        assert!(e.contains("missing field `a`"), "{e}");
    }

    #[cfg(feature = "authoring")]
    #[test]
    fn native_only_fields_load_everywhere() {
        let anim = json!({"clip": "library:walk", "root_motion": "in_place", "plant_feet": true});
        let a = from_value::<crate::ModelAnimation>(&anim).unwrap();
        assert_eq!(a.clip.as_deref(), Some("library:walk"));
        #[cfg(feature = "humanoid")]
        assert!(a.plant_feet && a.root_motion == crate::humanoid::RootMotion::InPlace);
        let m = json!({"src": "a.glb", "humanoid": {"hips": "pelvis"}});
        let m = from_value::<crate::Model>(&m);
        assert!(m.is_ok(), "{m:?}");
        let e = from_value::<crate::ModelAnimation>(&json!({"plant_foot": true}));
        assert!(e.is_err(), "other unknown fields still fail");
        let skin = json!({"color": "#d9a384", "skin": {"scatter": 0.6, "zones": {"t_zone": 1.5}}});
        let s = from_value::<crate::Material>(&skin);
        assert!(s.is_ok(), "{s:?}");
        #[cfg(feature = "face")]
        assert_eq!(s.unwrap().skin.unwrap().scatter, 0.6);
        assert!(from_value::<crate::Material>(&json!({"skins": {}})).is_err());
    }
}
