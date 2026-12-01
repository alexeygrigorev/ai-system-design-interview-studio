# Stitching Template

Use this structure at runtime:

```text
[BASE_PROMPT]

[SESSION_CONFIGURATION]

[PERSONA_BEHAVIOR_PROMPT]
```

Example:

```text
<BASE_PROMPT>
...AI Engineering interviewer prompt...
</BASE_PROMPT>

<SESSION_CONFIGURATION>
Candidate level: senior
Interview duration: 45 minutes
Interview topic: Design a RAG-based customer support assistant for an e-commerce company.
Feedback mode: end_only

Use the provided problem brief for scenario facts and constraints. The topic and interview settings guide selection and pacing of questions. Follow the live interview rules throughout the session.
</SESSION_CONFIGURATION>

<PERSONA_BEHAVIOR_PROMPT>
...Neutral Evaluator prompt...
</PERSONA_BEHAVIOR_PROMPT>
```

Recommended modular interpretation:

```text
Base prompt = what to evaluate
Session config = what interview to run
Persona prompt = how to behave
```

The persona prompt sets the interviewer’s interaction style. The base rubric and live interview rules apply to every persona.
