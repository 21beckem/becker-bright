import json


class ServiceMessage:
    def __init__(self, request_id, message_type, operation, data):
        if not isinstance(request_id, str) or not request_id:
            raise ValueError("request_id must be a nonempty string")
        if not isinstance(data, dict):
            raise TypeError("data must be an object")
        self.request_id = request_id
        self.message_type = message_type
        self.operation = operation
        self.data = data

    @classmethod
    def from_object(cls, value):
        return cls(value["id"], value["t"], value["op"], value["d"])

    def to_object(self):
        return {"v": 1, "id": self.request_id, "t": self.message_type,
                "op": self.operation, "d": self.data}

    def to_json(self):
        return json.dumps(self.to_object(), ensure_ascii=False, allow_nan=False)
