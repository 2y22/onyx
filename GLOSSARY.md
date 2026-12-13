# Onyx

Onyx is an object-oriented backend framework for Bun.

## Language

**Application**:
The running service that brings together one or more **Modules** and manages their lifecycle.

**Module**:
A boundary within an **Application** that can own services and **Endpoints**. Every **Endpoint** belongs to a **Module**.

**Endpoint**:
An HTTP operation identified by its method and path within an **Application**.

**Core**:
The mandatory part of Onyx shared by every **Application**, including those that serve no HTTP traffic.

**First-party Package**:
An optional capability maintained by Onyx and available to an **Application** through the same extension contracts as third-party packages.
