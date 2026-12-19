import asyncio
import logging
from pathlib import Path

from configuration import TtsConfiguration
from generator import ChatterboxGenerator
from protocol import ServiceProtocol
from server import TtsServer


def main():
    logging.basicConfig(level=logging.INFO)
    service_directory = Path(__file__).resolve().parent
    repository_root = service_directory.parents[2]
    configuration = TtsConfiguration.from_file(service_directory / "config.json")
    protocol = ServiceProtocol.from_directory(repository_root / "src" / "protocol" / "v1")
    generator = ChatterboxGenerator.from_object()
    server = TtsServer.from_object({"configuration": configuration,
                                    "protocol": protocol, "generator": generator})
    asyncio.run(server.run())


if __name__ == "__main__":
    main()
