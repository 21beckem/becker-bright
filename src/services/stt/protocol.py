import json
from pathlib import Path

from jsonschema import Draft202012Validator, ValidationError
from referencing import Registry, Resource

from messages import ServiceMessage


class ServiceProtocol:
    def __init__(self, validators):
        self.validators = validators

    @classmethod
    def from_directory(cls, directory):
        directory = Path(directory)
        names = ("envelope", "service", "stt", "tts")
        schemas = {
            name: json.loads((directory / f"{name}.schema.json").read_text(encoding="utf-8"))
            for name in names
        }
        registry = Registry()
        for name, schema in schemas.items():
            Draft202012Validator.check_schema(schema)
            registry = registry.with_resource(f"{name}.schema.json", Resource.from_contents(schema))
        validators = {
            name: Draft202012Validator(schema, registry=registry)
            for name, schema in schemas.items()
        }
        return cls(validators)

    def parse(self, raw):
        value = json.loads(raw)
        self.validators["envelope"].validate(value)
        operation = value["op"]
        message_type = value["t"]
        if message_type != "req":
            raise ValueError("Only requests may be sent to the STT service")
        if operation == "service.status":
            schema_name = "service"
        elif operation in ("stt.transcribe", "stt.align"):
            schema_name = "stt"
        else:
            raise LookupError("Unknown operation")
        self.validators[schema_name].validate(value)
        return ServiceMessage.from_object(value)

    def serialize(self, message):
        value = message.to_object()
        schema_name = "stt" if message.message_type in ("evt", "res") and message.operation in ("stt.transcribe", "stt.align") else "service"
        self.validators[schema_name].validate(value)
        return message.to_json()
