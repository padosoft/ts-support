<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

namespace Padosoft\OpenApi\Tests\Fixtures\Generated\Books\ListBooks;

use Padosoft\OpenApi\Data\Data;

final readonly class ListBooksInput implements Data
{
    public function __construct(
        public ListBooksQuery $query,
    ) {}
}
