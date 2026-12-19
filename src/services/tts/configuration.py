import json


class TtsConfiguration:
    def __init__(self, host, port):
        if not isinstance(host, str) or not host:
            raise ValueError("host must be a nonempty string")
        if not isinstance(port, int) or isinstance(port, bool) or not 1 <= port <= 65535:
            raise ValueError("port must be an integer between 1 and 65535")
        self.host = host
        self.port = port

    @classmethod
    def from_object(cls, values):
        if not isinstance(values, dict):
            raise TypeError("TTS configuration must be an object")
        return cls(values["host"], values["port"])

    @classmethod
    def from_file(cls, path):
        return cls.from_object(json.loads(path.read_text(encoding="utf-8")))
