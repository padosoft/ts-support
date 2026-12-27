<?php

declare(strict_types=1);

// Generated from the API definition. Do not edit.

use Padosoft\OpenApi\Routing\ApiRoutes;
use Padosoft\OpenApi\Tests\Fixtures\Generated\Books;

// Fixed paths come before paths with parameters.
ApiRoutes::add(Books\ListBooks\ListBooksEndpoint::class);
ApiRoutes::add(Books\CreateBook\CreateBookEndpoint::class);
ApiRoutes::add(Books\ImportBooks\ImportBooksEndpoint::class);
ApiRoutes::add(Books\GetStatus\GetStatusEndpoint::class);
ApiRoutes::add(Books\GetBook\GetBookEndpoint::class);
ApiRoutes::add(Books\EditBook\EditBookEndpoint::class);
ApiRoutes::add(Books\DeleteBook\DeleteBookEndpoint::class);
ApiRoutes::add(Books\LendBook\LendBookEndpoint::class);
