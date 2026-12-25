//! What a turn keeps about how it was answered.

use studio_cmd::{PreviewShot, PreviewViewer, Studio, Thinking, TurnRequest};
use studio_db::seeds;

#[test]
fn a_turn_keeps_reasoning_previews_and_why_no_model_answered() {
    let mut studio = Studio::open(seeds::load("empty-studio").unwrap()).unwrap();
    let request = TurnRequest {
        thread: "thread_main".into(),
        prompt: "can you help".into(),
        reply: "Nothing to do.".into(),
        no_model: Some("Anthropic: no API key".into()),
        thinking: Some(Thinking {
            text: "Weigh it.".into(),
            ms: 2400,
        }),
        previews: vec![PreviewShot {
            frames: Vec::new(),
            frame: 72,
            view: "hero".into(),
            width: 960,
            height: 540,
            thumbnail: Some("data:image/jpeg;base64,AA==".into()),
            viewer: Some(PreviewViewer::Model),
        }],
        unreviewed: Some("no vision reviewer is connected".into()),
        project_skills: vec!["house-style".into()],
        ..TurnRequest::default()
    };
    let turn = studio.run_turn(request);
    let saved = serde_json::to_value(&turn).unwrap();
    assert_eq!(saved["no_model"], "Anthropic: no API key");
    assert_eq!(saved["thinking"]["ms"], 2400);
    assert_eq!(saved["previews"][0]["view"], "hero");
    assert_eq!(saved["previews"][0]["viewer"], "model");
    assert_eq!(saved["unreviewed"], "no vision reviewer is connected");
    assert_eq!(saved["project_skills"][0], "house-style");

    let plain = studio.run_turn(TurnRequest {
        thread: "thread_main".into(),
        ..TurnRequest::default()
    });
    let saved = serde_json::to_value(&plain).unwrap();
    for field in ["no_model", "thinking", "previews"] {
        assert!(saved.get(field).is_none(), "{field}");
    }
}
