# Onyx

Onyx is an object-oriented backend framework for Bun.

## Language

**Application**:
The running service that brings together one or more **Modules** and manages their lifecycle.

**Module**:
A boundary within an **Application** that owns **Endpoints** and services. Every **Endpoint** belongs to a **Module**.

**Endpoint**:
An HTTP operation identified by its method and path within an **Application**.
