from dataclasses import dataclass
import importlib.util
from importlib.metadata import PackageNotFoundError, version
import subprocess
import sys


@dataclass(frozen=True)
class PackageRequirement:
    distribution_name: str
    version_specifier: str

    @property
    def pip_requirement(self):
        return f'{self.distribution_name}{self.version_specifier}'


REQUIRED_PACKAGES = {
    'chatterbox': PackageRequirement('chatterbox-tts', '>=0.1.7,<0.2'),
    'numpy': PackageRequirement('numpy', ''),
    'soundfile': PackageRequirement('soundfile', ''),
    'websockets': PackageRequirement('websockets', '>=14,<18'),
    'jsonschema': PackageRequirement('jsonschema', '>=4.18,<5'),
    'referencing': PackageRequirement('referencing', '>=0.30,<1'),
    'setuptools': PackageRequirement('setuptools', '<82'),
}
if sys.platform == 'win32':
    REQUIRED_PACKAGES['_curses'] = PackageRequirement('windows-curses', '')


def load_requirement_parser():
    try:
        from packaging.requirements import Requirement
    except ModuleNotFoundError:
        subprocess.check_call([sys.executable, '-m', 'pip', 'install', 'packaging'])
        from packaging.requirements import Requirement
    return Requirement


def is_available(import_name):
    return importlib.util.find_spec(import_name) is not None


def is_version_satisfied(package, requirement_parser):
    try:
        installed_version = version(package.distribution_name)
    except PackageNotFoundError:
        return False
    requirement = requirement_parser(package.pip_requirement)
    return requirement.specifier.contains(installed_version, prereleases=True)


def get_packages_to_install(requirement_parser):
    return [
        package.pip_requirement
        for import_name, package in REQUIRED_PACKAGES.items()
        if not is_available(import_name) or not is_version_satisfied(package, requirement_parser)
    ]


def main():
    requirement_parser = load_requirement_parser()
    packages_to_install = get_packages_to_install(requirement_parser)
    if packages_to_install:
        print(f'Installing missing or incompatible packages: {", ".join(packages_to_install)}')
        subprocess.check_call([sys.executable, '-m', 'pip', 'install', *packages_to_install])
    else:
        print('All required packages are installed at compatible versions.')


if __name__ == '__main__':
    main()
