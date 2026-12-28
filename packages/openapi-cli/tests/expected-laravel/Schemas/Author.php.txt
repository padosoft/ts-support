<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Fixtures\Generated\Schemas;

use Padosoft\OpenApi\Data\Data;

final readonly class Author implements Data
{
    public function __construct(
        public string $name,
        public ?int $born,
    ) {}
}
