.PHONY: help tree

help:
	@echo "aliss repository scaffold"
	@echo ""
	@echo "Targets:"
	@echo "  tree  Show the top-level repository layout"

tree:
	@find . -maxdepth 3 -type d -not -path './.git*' | sort
