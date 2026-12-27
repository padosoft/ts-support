<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Fixtures\Generated\Events;

/** For `schemas` in `config/openapi-events.php`. */
final class SchemaMap
{
    /** @return array<string, string> The schema file of the data of each event, by wire type. */
    public static function all(): array
    {
        return [
            BookLent::TYPE => dirname(__DIR__).'/json-schemas/events/book-lent.v1.json',
            BookAdded::TYPE => dirname(__DIR__).'/json-schemas/events/book-added.v1.json',
        ];
    }
}
