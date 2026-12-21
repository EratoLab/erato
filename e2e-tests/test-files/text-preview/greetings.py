"""Print a greeting for each member of the team."""


def greet(name: str) -> str:
    return f"Hello, {name}! 👋"


if __name__ == "__main__":
    for member in ["Zoë", "李", "Jürgen"]:
        print(greet(member))
