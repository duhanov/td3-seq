# Имя приложения Live можно переопределить: make live LIVE="Ableton Live 12 Standard"
LIVE ?= Ableton Live 12 Suite

.PHONY: help test build device all live clean

help:
	@echo "make build  - собрать device/td3.js"
	@echo "make test   - прогнать тесты"
	@echo "make device - заново сгенерировать device/td3.amxd (правки из Max пропадут)"
	@echo "make all    - тесты, сборка и девайс"
	@echo "make live   - собрать скрипт и девайс, открыть Ableton Live и папку device/"
	@echo "make clean  - удалить собранные скрипты"

test:
	npm test

build:
	npm run build

device:
	node scripts/device.js

# Пересоздаётся, только если генератор или список ладов новее: сохранённое из Max не затирается.
device/td3.amxd: scripts/device.js src/scales.js src/rhythms.js
	node scripts/device.js

all: test build device/td3.amxd

live: build device/td3.amxd
	open -a "$(LIVE)"
	open device

clean:
	rm -f device/td3.js device/td3pitch.js
