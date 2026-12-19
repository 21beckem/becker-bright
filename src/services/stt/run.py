import asyncio
import logging
from pathlib import Path

from configuration import SttConfiguration
from protocol import ServiceProtocol
from server import SttServer
from transcriber import WhisperXTranscriber


def main():
    logging.basicConfig(level=logging.INFO)
    service_directory = Path(__file__).resolve().parent
    repository_root = service_directory.parents[2]
    configuration = SttConfiguration.from_file(service_directory / "config.json")
    protocol = ServiceProtocol.from_directory(repository_root / "src" / "protocol" / "v1")
    transcriber = WhisperXTranscriber.from_object()
    server = SttServer.from_object({"configuration": configuration,
                                    "protocol": protocol, "transcriber": transcriber})
    asyncio.run(server.run())


if __name__ == "__main__":
    main()
